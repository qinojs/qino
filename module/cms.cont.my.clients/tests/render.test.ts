import { test } from "node:test";
import { assert, assertEquals, assertStringIncludes, fakeT } from "@qino/qino/tests";

import { cms } from "../plugin.ts";
import manifest from "../manifest.json" with { type: "json" };

const { name, dependencies } = manifest;

const links = [
  { client_id: 5, save_login: true },
  { client_id: 6, save_login: false },
];
const seen = [
  { client_id: 5, time: Math.floor(Date.now() / 1000), user_agent: "Mozilla/5.0 (X11; Linux x86_64) Firefox/128.0", ip: "1.2.3.4" },
  { client_id: 6, time: 1600000100, user_agent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) CriOS/120", ip: "5.6.7.8" },
];

// render asks for the client_usr links first, then the newest log row of each device
const query = (parts: TemplateStringsArray) => Promise.resolve(parts[0].includes("client_usr") ? links : seen);
const node = { app: { t: fakeT, db: { query } } } as never;
// what u2.assets() writes to: the page's files and the csp sources it allows
const res = () => ({ html: { importMap: new Map(), styles: new Set<string>(), scripts: new Set() }, csp: { "style-src": {}, "script-src": {}, "connect-src": {} } });
const page = res();
const ctx = { user: {}, userId: 7, clientId: "5", req: { clientIp: "1.2.3.4" }, res: page } as never;

test("cms.cont.my.clients lists the user's devices", async () => {
  assertEquals(name, "cms.cont.my.clients");
  assertEquals(dependencies, ["cms", "u2"]);

  const output = String(await cms.node.render(node, { ctx }));
  assertStringIncludes(output, "Firefox · Linux");
  assertStringIncludes(output, "Chrome · iOS");
  assertStringIncludes(output, "<strong>1.2.3.4</strong>"); // own ip
  assertStringIncludes(output, "<strong>This device</strong>"); // own client
  assertStringIncludes(output, "data-logout=\"5\" data-self");
  assert(!output.includes("data-logout=\"6\" data-self"));
  // in the head, not left to u2/auto.js: the table would show unstyled first
  assert([...page.html.styles].some((url) => url.endsWith("class/table/table.css")));
});

test("cms.cont.my.clients asks guests to sign in", async () => {
  assertStringIncludes(String(await cms.node.render(node, { ctx: { res: res() } } as never)), "Please sign in.");
});
