import { test } from "node:test";
import assert from "node:assert/strict";
import process from "node:process";

import { sys } from "../lib/sys.ts";

const lib = new URL("../lib/sys.ts", import.meta.url).href;

/** Runs `code` as its own process in the current runtime. */
async function run(code: string) {
  const args = sys.runtime.startsWith("Deno") ? ["eval", code]
    : sys.runtime.startsWith("Bun") ? ["-e", code]
    : ["--input-type=module", "-e", code];
  const { code: exit, stdout, stderr } = await sys.command(process.execPath, { args });
  const text = (b: Uint8Array) => new TextDecoder().decode(b);
  return { exit, out: text(stdout), err: text(stderr) };
}

const script = (stray: string) => `
  const { sys } = await import(${JSON.stringify(lib)});
  const app = () => new Response("ok");
  for (let i = 0; i < 2; i++) sys.serve({ port: 0, hostname: "127.0.0.1" }, app);
  setTimeout(() => { ${stray} }, 10);
  setTimeout(() => { console.log("alive"); sys.exit(0); }, 300);`;

test("sys.serve: a forgotten rejection is logged once and the server goes on", async () => {
  const { exit, out, err } = await run(script(`Promise.reject(new Error("stray"));`));
  assert.equal(exit, 0, err);
  assert.match(out, /alive/);
  assert.equal(err.split("unhandled rejection:").length, 2);
});

test("sys.serve: an uncaught exception still ends the process", async () => {
  const { exit, out } = await run(script(`throw new Error("stray");`));
  assert.equal(exit, 1);
  assert.doesNotMatch(out, /alive/);
});

test("sys.serve: a failure before serving still ends the process", async () => {
  const { exit } = await run(`await import(${JSON.stringify(lib)}); await Promise.reject(new Error("start"));`);
  assert.equal(exit, 1);
});
