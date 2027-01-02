import { test } from "node:test";
import { assertEquals, assertRejects, assertStringIncludes } from "@qino/qino/tests";

import { addresses, fill, freePort, parseApt, parseCaddy, parseDnf, parseFileCache, parseMeminfo, parseShow, parseSs, program } from "../host/helper.ts";
import { api, served } from "../api.ts";
import { call } from "../mod.ts";
import { cms } from "../plugin.ts";
import manifest from "../manifest.json" with { type: "json" };
import { list, renderList, renderUpdates } from "../render.ts";

import type { App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { List, Project } from "../host/helper.ts";

const t = (strings: TemplateStringsArray) => Promise.resolve(strings.join(""));
const app = { t } as unknown as App;

test("cms.backend.hosting: metadata is wired", () => {
  assertEquals(manifest.name, "cms.backend.hosting");
  assertEquals(manifest.dependencies, ["cms.backend"]);
  assertEquals(typeof cms.node.parts.list, "function");
  assertEquals(typeof cms.node.parts.updates, "function");
  assertEquals(typeof cms.node.api, "function");
});

test("cms.backend.hosting: systemctl show blocks", () => {
  const units = parseShow("Id=a.service\nActiveState=active\nMemoryCurrent=1024\n\nId=b.service\nActiveState=failed\nMemoryCurrent=[not set]\n");
  assertEquals(units.map((u) => [u.Id, u.ActiveState, u.MemoryCurrent]), [
    ["a.service", "active", "1024"],
    ["b.service", "failed", "[not set]"],
  ]);
});

test("cms.backend.hosting: program of a unit", () => {
  const exec = "{ path=/usr/local/bin/bun ; argv[]=/usr/local/bin/bun server.ts ; ignore_errors=no ; pid=0 }";
  assertEquals(program(exec), "bun");
  assertEquals(program(""), null);
});

test("cms.backend.hosting: caddy sites, ports, snippets and comments", () => {
  const sites = parseCaddy(`
(www) {
  redir https://{args[0]}{uri}
}
# a comment {
a.ch, b.ch {
    header -Via
    reverse_proxy 127.0.0.1:8091 # main
    handle /x {
        reverse_proxy localhost:8092
    }
}
c.ch {
    reverse_proxy 127.0.0.1:8093 {
        header_up Host {host}
    }
}`);
  assertEquals(sites, [
    { domains: ["a.ch", "b.ch"], ports: [8091, 8092] },
    { domains: ["c.ch"], ports: [8093] },
  ]);
});

test("cms.backend.hosting: listening sockets by unit", async () => {
  const ss = `LISTEN 0 511 127.0.0.1:8091 0.0.0.0:* users:(("deno",pid=10,fd=12))
LISTEN 0 511 0.0.0.0:8092 0.0.0.0:* users:(("node",pid=20,fd=3))
LISTEN 0 4096 0.0.0.0:22 0.0.0.0:* users:(("sshd",pid=1,fd=3))`;
  const units: Record<number, string> = { 10: "a.service", 20: "b.service" };
  const listen = await parseSs(ss, (pid) => Promise.resolve(units[pid]));
  assertEquals([...listen], [["a.service", ["127.0.0.1:8091"]], ["b.service", ["0.0.0.0:8092"]]]);
});

const server = (o: Partial<List["server"]> = {}): List["server"] => ({
  memory: { total: 8e9, available: 6e9 }, disk: { total: 100e9, available: 40e9 }, cpus: 4, load: [0.5, 0.25, 0.125],
  self: "ops.example", preview: "preview.example", templates: ["qino-deno"], ...o,
});
const project = (o: Partial<Project>): Project => ({
  name: "a", program: "deno", state: "active", sub: "running", since: null, restarts: 0, memory: 2048, cache: 4096, cpu: 3, tasks: 9,
  disk: null, listen: [], domains: [], ...o,
});

test("cms.backend.hosting: table flags sockets beside the proxy and escapes", async () => {
  const out = String(await renderList(app, { server: server(), projects: [
    project({ name: "<b>x", listen: ["127.0.0.1:8091"], domains: ["a.ch", "a.ch.preview.example"] }),
    project({ name: "b", state: "failed", listen: ["0.0.0.0:8092"] }),
  ] }));
  assertStringIncludes(out, "&lt;b&gt;x");
  assertStringIncludes(out, `<code>127.0.0.1:8091</code>`);
  assertStringIncludes(out, `title="Reachable without the proxy">0.0.0.0:8092</span>`);
  assertStringIncludes(out, `href="https://a.ch/"`);
  assertStringIncludes(out, `<a href="https://a.ch.preview.example/" target=_blank rel=noopener title="Preview Link"><u2-ico icon=visibility>👁</u2-ico></a>`);
  assertEquals(out.includes(">a.ch.preview.example<"), false);
  assertStringIncludes(out, "<td>deno\n");
  assertStringIncludes(out, "<u2-bytes>2048</u2-bytes>");
  assertStringIncludes(out, "var(--red)");
});

test("cms.backend.hosting: totals, server capacity, actions by state, never on itself", async () => {
  const out = String(await renderList(app, { server: server(), projects: [
    project({ name: "a", memory: 1000, cache: 7000, disk: 10, cpu: 2, tasks: 3 }),
    project({ name: "b", state: "inactive", memory: null, cache: null, disk: 20, cpu: null, tasks: null }),
    project({ name: "ops.example", memory: 500, cache: 700, disk: 5 }),
  ] }));
  assertStringIncludes(out, "<td class=-num><u2-bytes>1500</u2-bytes>"); // memory of all projects
  assertStringIncludes(out, "<td class=-num><u2-bytes>7700</u2-bytes>"); // their file cache
  assertStringIncludes(out, "<td class=-num><u2-bytes>2000000000</u2-bytes>"); // memory used on the server
  assertStringIncludes(out, "<td class=-num><u2-bytes>60000000000</u2-bytes>"); // disk used
  assertStringIncludes(out, "<td class=-num><u2-bytes>35</u2-bytes>"); // disk of all projects
  assertStringIncludes(out, "4 cores");
  assertStringIncludes(out, `<meter min=0 max="8000000000" value="2000000000" high="6400000000" optimum=0 title="25 %"></meter>`);
  assertStringIncludes(out, `<meter min=0 max="100000000000" value="60000000000" high="80000000000" optimum=0 title="60 %"></meter>`);
  assertStringIncludes(out, `data-verb=stop data-name="a"`);
  assertStringIncludes(out, `data-verb=start data-name="b"`);
  assertEquals(out.includes(`data-verb=stop data-name="b"`), false);
  assertEquals(/data-verb=(stop|restart|delete) data-name="ops.example"/.test(out), false);
  assertStringIncludes(out, `data-verb=log data-name="ops.example"`);
  // sorted by the plain numbers, not by what is displayed; an unknown one stays empty
  assertStringIncludes(out, `<td class=-num data-value="7000"><u2-bytes>7000</u2-bytes>`);
  assertStringIncludes(out, `<td class=-num data-value="">–`);
  assertStringIncludes(out, "<option>qino-deno</option>");
});

test("cms.backend.hosting: templates, ports and memory", () => {
  assertEquals(fill("{{domain}}:{{port}} {{other}}", { domain: "a.ch", port: "8097" }), "a.ch:8097 {{other}}");
  assertEquals(freePort(new Set([8090, 8091, 8093])), 8092);
  assertEquals(addresses("a.ch", "preview.s4.example.ch"), ["a.ch", "a.ch.preview.s4.example.ch"]);
  assertEquals(addresses("x.s4.example.ch", "preview.s4.example.ch"), ["x.s4.example.ch"]);
  assertEquals(addresses("a.ch", ""), ["a.ch"]);
  assertEquals(freePort(new Set(), [9000, 9000]), 9000);
  assertEquals(parseFileCache("anon 99053568\nfile 209268736\nkernel 28438528\nfile_mapped 8720384\n"), 209268736);
  assertEquals(parseFileCache(""), null);
  assertEquals(parseMeminfo("MemTotal:       8000 kB\nMemFree:  10 kB\nMemAvailable:   6000 kB\n"), { total: 8192000, available: 6144000 });
});

test("cms.backend.hosting: a missing helper is a message, not an error", async () => {
  const settings = { "cms.backend.hosting": { socket: "/nonexistent/hosting.sock" } };
  const out = String(await list({ app: { t, settings } } as unknown as Node));
  assertStringIncludes(out, "The hosting helper does not answer (<code>/nonexistent/hosting.sock</code>)");
});

test("cms.backend.hosting: pending packages from apt and dnf", () => {
  assertEquals(parseApt(`Listing...
caddy/any-version 2.11.9 amd64 [upgradable from: 2.11.8]
libsqlite3-0/noble-updates 3.45.1-1ubuntu2.9 amd64 [upgradable from: 3.45.1-1ubuntu2.8]
`), [{ name: "caddy", version: "2.11.9" }, { name: "libsqlite3-0", version: "3.45.1-1ubuntu2.9" }]);
  assertEquals(parseDnf(`
kernel.x86_64                        4.18.0-553.186.1.el8_10             baseos
sw-nginx.x86_64                      1.30.7.1-1.redhat.8                 plesk

Obsoleting Packages
kernel-headers.x86_64                4.18.0-553.178.1.el8_10             baseos
    kernel-headers.x86_64            4.18.0-553.177.1.el8_10             @baseos
`), [{ name: "kernel", version: "4.18.0-553.186.1.el8_10" }, { name: "sw-nginx", version: "1.30.7.1-1.redhat.8" }]);
  assertEquals(parseApt("Listing...\n"), []);
  assertEquals(parseDnf(""), []);
});

test("cms.backend.hosting: updates card", async () => {
  const runtimes = [{ path: "/usr/local/bin/bun", version: "1.4.4" }, { path: "/x/<y>", version: null }];
  const pending = String(await renderUpdates(app, { packages: [{ name: "caddy", version: "2.11.9" }], reboot: true, runtimes }));
  assertStringIncludes(pending, "1 pending");
  assertStringIncludes(pending, "Reboot required");
  assertStringIncludes(pending, "data-verb=upgrade");
  assertStringIncludes(pending, "<tr><td>caddy<td>2.11.9");
  assertStringIncludes(pending, "<code>/usr/local/bin/bun</code><td>1.4.4");
  assertStringIncludes(pending, "&lt;y&gt;");
  const current = String(await renderUpdates(app, { packages: [], reboot: false, runtimes: [] }));
  assertStringIncludes(current, "Up to date");
  assertEquals(current.includes("data-verb=upgrade"), false);
  assertEquals(current.includes("Reboot required"), false);
  assertStringIncludes(current, "data-verb=reboot");
});

test("cms.backend.hosting: call rejects cleanly on a missing socket", async () => {
  await assertRejects(() => call("/nonexistent/hosting.sock", "list"));
});

test("cms.backend.hosting: domains served per project, without the server's own names", () => {
  const technical = ["s4.example.com", "preview.s4.example.com", ""];
  assertEquals(served([
    { name: "a.ch", domains: ["a.ch", "www.a.ch", "*.a.ch", "a.ch.preview.s4.example.com"] },
    { name: "stopped.ch", domains: [] },
    { name: "draft.ch", domains: ["draft.s4.example.com"] },
    { name: "pool", domains: ["pool.ch"] },
  ], technical), [
    { name: "a.ch", domains: ["a.ch", "www.a.ch"] },
    { name: "stopped.ch", domains: ["stopped.ch"] },
  ]);
});

test("cms.backend.hosting: only superusers and the readers' group may read the domains", async () => {
  const may = (user: unknown, readers?: number) =>
    (api as any).domains.get.access({ user, app: { settings: { [manifest.name]: { readers } } } });
  const member = { superuser: false, grps: () => Promise.resolve([0, 5]) };
  assertEquals(await may(null, 5), false);
  assertEquals(await may({ superuser: true }), true);
  assertEquals(await may(member), false); // none set: not everyone's group 0
  assertEquals(await may(member, 6), false);
  assertEquals(await may(member, 5), true);
});
