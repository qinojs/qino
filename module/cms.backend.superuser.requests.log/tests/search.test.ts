import { test } from "node:test";
import { App, Ctx, fs, requestStorage } from "@qino/qino";
import { assertEquals } from "@qino/qino/tests";

import { cms } from "../plugin.ts";

import type { Node } from "@qino/qino/cms";

test("request log: explicit filters distinguish overlapping IDs and IP prefixes", async () => {
  await using app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  await app.init();
  await app.db.query`INSERT INTO log_ip (id, ip) VALUES (1, '10.0.0.1'), (2, '10.0.0.10'), (3, '::1')`;
  await app.db.query`INSERT INTO log (id, time, client_id, sess_id, ip_id) VALUES
    (11, 1, 12, 13, 1), (12, 1, 13, 11, 2), (13, 1, 11, 12, 3)`;
  const ctx = await Ctx.create(app, new Request("http://test/"), { appUrl: "/" });
  await requestStorage.run(ctx, async () => {
    const ids = async (search: string) => {
      const out = await cms.node.parts.list({ app } as Node, { ctx, vars: { filter: { search } } });
      return [...String(out).matchAll(/href="\?id=(\d+)"/g)].map(m => Number(m[1]));
    };
    assertEquals(await ids("client:11"), [13]);
    assertEquals(await ids("session:11"), [12]);
    assertEquals(await ids("id:11"), [11]);
    assertEquals(await ids("11"), [13, 12, 11]);
    assertEquals(await ids("ip:10.0.0.1"), [11]);
    assertEquals(await ids("ip:::1"), [13]);
    assertEquals(await ids("10.0.0.1"), [12, 11]);
  });
});
