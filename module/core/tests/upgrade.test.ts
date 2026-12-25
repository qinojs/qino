import { test } from "node:test";
import { assertEquals } from "./deps.ts";
import { digestStoredTokens, migrateSmalltext } from "../lib/upgrade.ts";
import { Db } from "../lib/db/Db.ts";
import { tokenDigest } from "../lib/crypto.ts";
import { unixTime } from "../lib/util.ts";
import { fs } from "../lib/fs.ts";
import { App } from "../mod.ts";

test("digestStoredTokens: plain tokens become digests, once", async () => {
  const app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  app.stores.add(import.meta.resolve("../../store.json"));
  await app.init();
  try {
    const { db } = app;
    await db.table("client").insert({ id: 1, hash: "plain-cid" });
    await db.table("sess").insert({ id: 1, token: "plain-sess", time: 0, access: unixTime() });
    await db.table("sess").insert({ id: 2, token: null, time: 0, access: 0 }); // cleared by the health check
    await digestStoredTokens(db);
    await digestStoredTokens(db); // a second run changes nothing
    assertEquals(await db.one`SELECT hash FROM client WHERE id = 1`, tokenDigest("plain-cid"));
    assertEquals(await db.one`SELECT token FROM sess WHERE id = 1`, tokenDigest("plain-sess"));
    assertEquals(await db.one`SELECT token FROM sess WHERE id = 2`, null);
    assertEquals(tokenDigest("plain-cid").length, 22);
    assertEquals((await app.sessions.load("plain-sess")).id, "1"); // the cookie still finds its session
  } finally {
    await new Promise((r) => setTimeout(r, 60));
    await app.db.close();
    await fs.remove(app.dir, { recursive: true });
  }
});

test("migrateSmalltext: language columns become rows, once", async () => {
  await using db = new Db("sqlite::memory:");
  await db.exec`CREATE TABLE smalltext (hash TEXT, namespace TEXT, original TEXT, count INTEGER DEFAULT 0, de TEXT DEFAULT '', fr TEXT, PRIMARY KEY (hash, namespace))`;
  await db.exec`CREATE TABLE smalltext_lang (hash TEXT, namespace TEXT, lang TEXT, text TEXT, PRIMARY KEY (hash, namespace, lang))`;
  await db.exec`INSERT INTO smalltext (hash, namespace, original, de, fr) VALUES ('h1', '', 'Save', 'Speichern', NULL), ('h2', 'cms', 'Open', '', 'Ouvrir')`;
  await db.loadTables();

  await migrateSmalltext(db);
  assertEquals(await db.query`SELECT hash, namespace, lang, text FROM smalltext_lang ORDER BY hash`, [
    { hash: "h1", namespace: "", lang: "de", text: "Speichern" },
    { hash: "h2", namespace: "cms", lang: "fr", text: "Ouvrir" },
  ]);
  assertEquals([...db.table("smalltext").fields!.keys()].sort(), ["count", "hash", "namespace", "original"]);
  await migrateSmalltext(db); // again: nothing to do
  assertEquals(Number(await db.one`SELECT count(*) FROM smalltext_lang`), 2);
});
