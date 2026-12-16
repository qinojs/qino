import { test } from "node:test";
import { Output } from "@qino/qino";
import { assertEquals } from "@qino/qino/tests";

import { reports, suspects } from "../mod.ts";
import { get, settle, withApp } from "./app.ts";

test("security: suspicious paths stop early, report and eventually block the IP", () => withApp(async (app) => {
  for (const path of ["bulk/.env", "_profiler/phpinfo", "backup.sql", "server-status"]) assertEquals((await get(app, "7.7.7.7", path)).status, 404);
  await settle();
  assertEquals((await get(app, "7.7.7.7")).status, 429);
  assertEquals(reports(app)[0].reason, "suspicious path: server-status");

  // existing paths count nothing
  await get(app, "8.8.8.8");
  assertEquals(suspects(app).map((s) => s.key), ["7.7.7.7"]);
}));

test("security: 404s on foreign paths report lightly, unless security.foreignPaths is off", () => withApp(async (app) => {
  await get(app, "8.8.8.8", "kontakt.php");
  await get(app, "8.8.8.8", "css/style.css");
  await get(app, "8.8.8.8", "admin/reports");
  await settle();
  assertEquals(reports(app).map((r) => r.reason), ["foreign path: admin/reports", "foreign path: css/style.css", "foreign path: kontakt.php"]);

  await app.settings.security.foreignPaths(false);
  await get(app, "9.9.9.9", "wp-admin/");
  await settle();
  assertEquals(suspects(app).map((s) => s.key), ["8.8.8.8"]);
}));

test("security: early paths never reach routing, foreign paths can exist or redirect", () => withApp(async (app) => {
  const routed: string[] = [];
  app.on("route", ({ ctx }) => {
    routed.push(ctx.req.appPath);
    throw new Output("Found", { status: ctx.req.appPath === "old.php" ? 301 : 200 });
  });
  for (const path of ["%2eenv", "nested/.GIT/config", "wp-admin/install.php"]) {
    assertEquals((await get(app, "7.7.7.7", path)).status, 404);
  }
  assertEquals(routed, []);
  assertEquals(reports(app).length, 3);
  assertEquals(Math.round(suspects(app)[0].strength), 45);
  assertEquals((await get(app, "8.8.8.8", "assets/app.js")).status, 200);
  assertEquals((await get(app, "8.8.8.8", "old.php")).status, 301);
  await settle();
  assertEquals(routed, ["assets/app.js", "old.php"]);
  assertEquals(reports(app).length, 3);
}));

test("security: environment variants and exposed configuration or backup files stop early", () => withApp(async (app) => {
  const routed: string[] = [];
  app.on("route", ({ ctx }) => {
    routed.push(ctx.req.appPath);
    throw new Output("Found", { status: 200 });
  });
  const paths = [".env.local", ".env.production", "nested/.env.backup", "%2eenv.staging", ".env-test", "config.php", "backup.zip"];
  for (const [i, path] of paths.entries()) {
    assertEquals((await get(app, `10.0.0.${i + 1}`, path)).status, 404);
  }
  assertEquals(reports(app).length, paths.length);
  assertEquals(routed, []);
  assertEquals((await get(app, "10.0.0.20", "assets/app.env.js")).status, 200);
  assertEquals((await get(app, "10.0.0.20", "de/backend/superuser/server-status")).status, 200);
  assertEquals(routed, ["assets/app.env.js", "de/backend/superuser/server-status"]);
}));
