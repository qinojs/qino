/**
 * Data upgrades between qino versions, run at boot before any request. Each step is idempotent and
 * dated: once every installation has run it, it is deleted. (Migrating from the PHP CMS is not
 * here, see the store meta/migrate_from_php.)
 */
import { sql } from "../deps.ts";
import { tokenDigest } from "./crypto.ts";

import type { Db } from "./db/Db.ts";

export async function upgrade(db: Db): Promise<void> {
  await migrateSmalltext(db); // before any locale is imported
  await digestStoredTokens(db);
}

/** 2026-11: smalltext had a column per language (as in the PHP CMS): its translations move to
 *  smalltext_lang, the columns go. Without such columns it does nothing. PHP databases need it too:
 *  when it is deleted here, it moves to meta/migrate_from_php. */
export async function migrateSmalltext(db: Db): Promise<void> {
  const langs = [...db.table("smalltext").fields?.keys() ?? []].filter((c) => /^[a-z]{2,3}$/.test(c));
  if (!langs.length) return;
  await db.transaction(async () => {
    for (const l of langs) {
      await db.exec`INSERT INTO smalltext_lang (hash, namespace, lang, text)
        SELECT s.hash, s.namespace, ${l}, ${sql.id(l)} FROM smalltext s WHERE COALESCE(${sql.id(l)}, '') <> ''
        AND NOT EXISTS (SELECT 1 FROM smalltext_lang x WHERE x.hash = s.hash AND x.namespace = s.namespace AND x.lang = ${l})`;
      await db.exec`ALTER TABLE smalltext DROP COLUMN ${sql.id(l)}`;
    }
  });
  await db.loadTables();
}

/** 2026-12: cookie tokens are stored as digest; plain ones of older versions are converted. Each row
 *  once (digests start with `~`), so an interrupted run just continues. */
export async function digestStoredTokens(db: Db): Promise<void> {
  for (const [table, col] of [["client", "hash"], ["sess", "token"]]) {
    const t = sql.id(table), c = sql.id(col);
    const rows = await db.query`SELECT id, ${c} AS v FROM ${t} WHERE ${c} <> '' AND ${c} NOT LIKE '~%'`;
    if (!rows.length) continue;
    await db.transaction(async () => {
      for (const r of rows) await db.exec`UPDATE ${t} SET ${c} = ${tokenDigest(String(r.v))} WHERE id = ${r.id}`;
    });
    console.log(`core: ${rows.length} ${table} tokens stored as digest`);
  }
}
