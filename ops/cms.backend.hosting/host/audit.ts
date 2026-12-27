// Known vulnerabilities in what the package manager of the server does not update: the npm packages of
// the projects and the runtimes. Prints one line per finding, nothing if there is none. Changes nothing.
//   bun audit.ts [state file]   # as root; with a state file only what it has not reported before
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";

const WWW = "/var/www";
const BIN = "/usr/local/bin";
const ECOSYSTEM: Record<string, string> = { bun: "npm", deno: "crates.io" }; // where osv.dev lists the runtime
const SEVERE = ["high", "critical"];
const [stateFile] = process.argv.slice(2);

type Finding = { key: string; text: string };

// exit codes are ignored: an audit with findings exits with 1
const run = (cmd: string, args: string[], opts = {}) => new Promise<string>((resolve) =>
  execFile(cmd, args, { timeout: 60_000, maxBuffer: 1 << 24, ...opts }, (_err, stdout) => resolve(String(stdout))));

const runtimes = (await readdir(BIN)).filter((name) => /^(bun|deno)(-[\d.]+)?$/.test(name)).sort();
const bun = `${BIN}/${runtimes.filter((name) => name.startsWith("bun")).at(-1)}`;

/** The packages of a project, asked as its owner: root runs nothing with a project's configuration. */
async function packages(name: string): Promise<Finding[]> {
  const cwd = `${WWW}/${name}`;
  const { uid, gid } = await stat(cwd);
  const out = await run(bun, ["audit", "--json"], { cwd, uid, gid, env: { HOME: "/tmp", PATH: "/usr/bin:/bin" } });
  const found = JSON.parse(out) as Record<string, { url: string; title: string; severity: string }[]>;
  return Object.entries(found).flatMap(([pkg, list]) => list
    .filter(({ severity }) => SEVERE.includes(severity))
    .map(({ url, title, severity }) => ({ key: `${name} ${pkg} ${url}`, text: `${name}: ${severity}: ${title} ${url}` })));
}

async function runtime(name: string): Promise<Finding[]> {
  const version = (await run(`${BIN}/${name}`, ["--version"])).match(/\d+\.\d+\.\d+/)?.[0];
  if (!version) throw new Error("no version");
  const pkg = name.split("-")[0];
  const res = await fetch("https://api.osv.dev/v1/query", {
    method: "POST",
    body: JSON.stringify({ version, package: { name: pkg, ecosystem: ECOSYSTEM[pkg] } }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`osv.dev: ${res.status}`);
  const { vulns = [] } = await res.json() as { vulns?: { id: string; summary?: string }[] };
  return vulns.map(({ id, summary = "" }) => ({
    key: `${name} ${version} ${id}`, text: `${name} ${version}: ${summary} https://osv.dev/${id}`,
  }));
}

// a check that fails is a finding too, otherwise silence would look like safety
const check = (name: string, fn: (name: string) => Promise<Finding[]>) =>
  fn(name).catch((e) => [{ key: `${name} unchecked`, text: `${name}: not checked: ${e.message}` }]);

const findings: Finding[] = [];
for (const name of runtimes) findings.push(...await check(name, runtime));
for (const name of (await readdir(WWW)).sort()) {
  if (existsSync(`${WWW}/${name}/bun.lock`)) findings.push(...await check(name, packages));
  else if (existsSync(`${WWW}/${name}/package.json`) || existsSync(`${WWW}/${name}/deno.json`))
    findings.push({ key: `${name} unchecked`, text: `${name}: not checked: no bun.lock` });
}

const known: string[] = stateFile && existsSync(stateFile) ? JSON.parse(await readFile(stateFile, "utf8")) : [];
for (const { key, text } of findings) if (!known.includes(key)) console.log(text);
if (stateFile) await writeFile(stateFile, JSON.stringify(findings.map(({ key }) => key)));
