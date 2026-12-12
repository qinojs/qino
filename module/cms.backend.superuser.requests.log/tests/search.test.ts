import { createHash } from "node:crypto";
import { test } from "node:test";
import { App, Ctx, fs, requestStorage } from "@qino/qino";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { cms } from "../plugin.ts";

import type { Node } from "@qino/qino/cms";

test("request log: explicit filters distinguish overlapping IDs and IP prefixes", async () => {
  await using app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  await app.init();
  await app.db.query`INSERT INTO usr (id, username) VALUES (21, 'alex'), (22, 'alex21')`;
  await app.db.query`INSERT INTO sess (id, usr_id) VALUES (11, 21), (12, 22)`;
  await app.db.query`INSERT INTO log_ip (id, ip) VALUES (1, '10.0.0.1'), (2, '10.0.0.10'), (3, '::1')`;
  const url = "https://test/a_b?q=50%25&x=1";
  for (const [i, value] of [url, url + "2", "https://test/axb?q=50%25&x=1"].entries()) {
    await app.db.table("log_url").insert({ id: i + 1, hash: createHash("md5").update(value).digest("hex"), url: value });
  }
  await app.db.query`INSERT INTO log (id, time, client_id, sess_id, ip_id, url_id, referer_id) VALUES
    (11, 1, 12, 13, 1, 1, 3), (12, 1, 13, 11, 2, 2, 1), (13, 1, 11, 12, 3, 3, 2)`;
  const ctx = await Ctx.create(app, new Request("http://test/"), { appUrl: "/" });
  await requestStorage.run(ctx, async () => {
    const list = (search: string) => cms.node.parts.list({ app } as Node, { ctx, vars: { filter: { search } } });
    const ids = async (search: string) => {
      const out = await list(search);
      return [...String(out).matchAll(/href="\?id=(\d+)"/g)].map(m => Number(m[1]));
    };
    const out = String(await list("id:12"));
    for (const search of ["user:21", "client:13", "ip:10.0.0.10"]) {
      assertStringIncludes(out, `href="?search=${encodeURIComponent(search)}"`);
    }
    assertEquals(await ids(`url:${url}`), [11]);
    assertEquals(await ids(`referer:${url}`), [12]);
    assertEquals(await ids(`url:${url}*`), [12, 11]);
    assertEquals(await ids(`referer:${url}*`), [13, 12]);
    assertEquals(await ids("url:https://test/A*"), []);
    assertEquals(await ids("user:21"), [12]);
    assertEquals(await ids("user:alex"), [13, 12]);
    assertEquals(await ids("ip:10.0.0.1*"), [12, 11]);
    assertEquals(await ids("10.0.*"), [12, 11]);
    assertEquals(await ids("ip:10.0.*"), [12, 11]);
    assertEquals(await ids("ip:10.0.0"), []);
    assertEquals(await ids("10.0.0"), [12, 11]);
    assertEquals(await ids("client:11"), [13]);
    assertEquals(await ids("session:11"), [12]);
    assertEquals(await ids("id:11"), [11]);
    assertEquals(await ids("11"), [13, 12, 11]);
    assertEquals(await ids("ip:10.0.0.1"), [11]);
    assertEquals(await ids("ip:::1"), [13]);
    assertEquals(await ids("10.0.0.1"), [12, 11]);
  });
});
