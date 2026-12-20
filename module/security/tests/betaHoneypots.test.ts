import { test } from "node:test";
import { assert, assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { reports } from "../mod.ts";
import { get, settle, withApp } from "./app.ts";

test("security: betaHoneypots are off by default", () => withApp(async (app) => {
  app.on("route", ({ ctx }) => {
    if (ctx.req.appPath === "page") ctx.res.html.content = "<p>hi</p>";
  });
  const robots = await (await get(app, "1.1.1.1")).text();
  const trap = robots.match(/^Disallow: \/site\/(.+)$/m)?.[1] ?? "";
  assert(/^[\w-]{8}\/$/.test(trap), trap);

  const res = await get(app, "6.6.6.1", trap);
  assertEquals(res.status, 404);

  await get(app, "6.6.6.2", "?q=1%20union%20select%202");
  await settle();
  assertEquals(reports(app).map((r) => r.ip), ["6.6.6.1"]);

  const page = await (await get(app, "1.1.1.2", "page")).text();
  assert(!page.includes(trap), page);
}));

test("security: betaHoneypots serve decoy links, inject HTML decoys, and catch exploit patterns", () => withApp(async (app) => {
  await app.settings.security.betaHoneypots.set(true);
  app.on("route", ({ ctx }) => {
    if (ctx.req.appPath === "page") ctx.res.html.content = "<p>hi</p>";
  });
  const robots = await (await get(app, "1.1.1.1")).text();
  const trap = robots.match(/^Disallow: \/site\/(.+)$/m)?.[1] ?? "";
  assert(/^[\w-]{8}\/$/.test(trap), trap);

  // 1. Decoy follow-up page on trap path → following a link hits BLOCK (30 + 30 = 60 ≥ 50).
  const decoyRes = await get(app, "6.6.6.6", trap);
  assertEquals(decoyRes.status, 200);
  const decoyBody = await decoyRes.text();
  const nextPath = decoyBody.match(new RegExp(`href="/site/(${trap}[^"]+)"`))?.[1] ?? "";
  assert(nextPath.startsWith(trap), decoyBody);

  await get(app, "6.6.6.6", nextPath);
  await settle();
  const blocked = await get(app, "6.6.6.6", "");
  assertEquals(blocked.status, 429);

  // 2. HTML comment and hidden link injected on real HTML responses.
  const page = await (await get(app, "1.1.1.2", "page")).text();
  assertStringIncludes(page, `<!-- /site/${trap}c/ -->`);
  assertStringIncludes(page, `<style>a[href="/site/${trap}l/"]{display:none!important}</style>`);
  assertStringIncludes(page, `<a href="/site/${trap}l/" rel="nofollow" aria-hidden="true" tabindex="-1" hidden></a>`);

  // 3. Exploit patterns in decoded path/query are reported with weight 20.
  await get(app, "6.6.6.7", "?q=1%20UNION%20SELECT%20password");
  await get(app, "6.6.6.8", "..%2fetc/passwd");
  await get(app, "6.6.6.9", "?x=<script>alert(1)</script>");
  await settle();
  const patternReports = reports(app).filter((r) => r.reason.startsWith("suspicious pattern:"));
  assertEquals(patternReports.map((r) => [r.ip, r.weight]).sort(), [
    ["6.6.6.7", 20],
    ["6.6.6.8", 20],
    ["6.6.6.9", 20],
  ]);
}));
