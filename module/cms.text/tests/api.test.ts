import { test } from "node:test";
import { App, Db, fs, invoke, runAs } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { assertEquals } from "@qino/qino/tests";
import { service } from "../api.ts";

test("cms.text api: are-translated tells missing translations from texts that are empty everywhere", async () => {
  const db = new Db("sqlite::memory:");
  await db.exec`CREATE TABLE text_lang (text_id INTEGER, lang TEXT, text TEXT, PRIMARY KEY (text_id, lang))`;
  const rows: [number, string, string | null][] = [[1, "de", "Hallo"], [1, "en", "Hello"], [2, "de", "Nur deutsch"], [3, "de", ""], [3, "en", null]];
  for (const [id, lang, text] of rows) await db.exec`INSERT INTO text_lang (text_id, lang, text) VALUES (${id}, ${lang}, ${text})`;
  const ctx = { app: { db }, lang: "en" } as never;
  assertEquals(await service(ctx).isTranslated([1, 2, 3, 4]), { 1: true, 2: false });
  assertEquals(await service(ctx).isTranslated([]), {});
});

test("cms.text api: an editor reads a text of a real node, an unknown id gives nothing", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  try {
    app.stores.add(import.meta.resolve("../../store.json")).add("cms.text");
    await app.init();
    await app.settings.core.url("https://example.test/");
    const su = Number(await app.db.table("usr").insert({ username: "su", pw: "", active: true, superuser: true }));
    await runAs(app, su, "test", async () => {
      const node = await cms(app).node(1), lang = app.languages.all[0];
      await node.title(lang, "Hello");
      await node.text("main", lang, "World");
      const title = await app.db.one`SELECT title_id FROM page WHERE id = ${node.id}`;
      const main = await app.db.one`SELECT text_id FROM page_text WHERE page_id = ${node.id} AND name = 'main'`;
      const read = async (id: unknown) => (await invoke(app.apiTree, "GET", `/cms.text/text/${id}`) as { text: string }[])[0]?.text;
      assertEquals([await read(title), await read(main)], ["Hello", "World"]);
      assertEquals(await invoke(app.apiTree, "GET", "/cms.text/text/999999"), false);
    });
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100)); // writes in the background
    await fs.remove(dir, { recursive: true });
  }
});
