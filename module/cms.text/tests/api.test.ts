import { test } from "node:test";
import { Db } from "@qino/qino";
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
