import { test } from "node:test";
import { fs } from "../lib/fs.ts";
import { App } from "../mod.ts";
import { assertEquals } from "./deps.ts";

test("log: a request whose new ip another request inserts first is logged all the same", async () => {
  const app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  await app.init();
  try {
    // the other request wins the race: its row is there by the time this insert runs
    let raced = false;
    app.db.on("table:insert-before", async ({ table, data }) => {
      if (String(table) !== "log_ip" || raced) return;
      raced = true;
      await app.db.exec`INSERT INTO log_ip (ip) VALUES (${data.ip})`;
    });
    const res = await app.fetch(new Request("https://example.test/"));
    await res.text();
    await new Promise((resolve) => setTimeout(resolve, 200)); // the log is written in the background
    assertEquals(raced, true);
    assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM log_ip`), 1);
    assertEquals(Number(await app.db.one`SELECT COUNT(*) FROM log WHERE ip_id = (SELECT id FROM log_ip)`), 1);
  } finally {
    await app.db.close();
    await fs.remove(app.dir, { recursive: true });
  }
});
