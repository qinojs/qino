import { test } from "node:test";
import { Db } from "@qino/qino";
import { assertEquals } from "@qino/qino/tests";

import { migrateVideo } from "./migrateVideo.ts";

import type { App } from "@qino/qino";

test("migrate_from_php: videos get one link and the settings of cms.cont.video.embed", async () => {
  const db = new Db("sqlite::memory:");
  await db.query`CREATE TABLE page (id INTEGER PRIMARY KEY, module TEXT, settings TEXT)`;
  await db.query`CREATE TABLE page_text (page_id INTEGER, name TEXT, text_id INTEGER)`;
  await db.query`CREATE TABLE text_lang (text_id INTEGER, lang TEXT, text TEXT)`;
  await db.query`CREATE TABLE qg_setting (id INTEGER PRIMARY KEY, basis INTEGER, "offset" TEXT, value TEXT)`;
  await db.exec`INSERT INTO qg_setting (id, basis, "offset", value) VALUES (1, 0, 'core', ''), (2, 1, 'langs', 'de,en')`;
  const youtube = JSON.stringify({ _h2w: "0.7494", controls: "0", loop: "0", mute: "0", autoplay: "0", start: "12" });
  const vimeo = JSON.stringify({ _ratio: { de: "1.7666666666667" }, background: "1", title: "" });
  await db.exec`INSERT INTO page (id, module, settings) VALUES (1, 'cms.cont.video.youtube2', ${youtube}), (2, 'cms.cont.video.vimeo1', ${vimeo}),
    (3, 'cms.cont.video.youtube2', NULL), (4, 'cms.cont.text', '{}')`;
  await db.exec`INSERT INTO page_text (page_id, name, text_id) VALUES (1, '__url', 1), (2, '__url', 2), (3, '__url', 3)`;
  await db.exec`INSERT INTO text_lang (text_id, lang, text) VALUES (1, 'en', 'https://youtu.be/A1PTOPiBofI'), (1, 'de', 'https://youtu.be/SQwZ44agKLY'),
    (2, 'de', 'https://vimeo.com/433983829/a068371111'), (3, 'de', 'dQw4w9WgXcQ')`;

  await migrateVideo({ db } as App);
  assertEquals((await db.query`SELECT settings FROM page ORDER BY id`).map((r) => JSON.parse(String(r.settings))), [
    { url: "https://youtu.be/SQwZ44agKLY?start=12", info: { link: "https://youtu.be/SQwZ44agKLY?start=12", ratio: "4/3", title: "" }, controls: false },
    { url: "https://vimeo.com/433983829/a068371111", info: { link: "https://vimeo.com/433983829/a068371111", ratio: "9/16", title: "" }, autoplay: true, muted: true, loop: true, controls: false },
    { url: "https://youtu.be/dQw4w9WgXcQ" },
    {},
  ]);

  await db.close();
});
