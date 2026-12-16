// deno-lint-ignore-file no-explicit-any
import { getCtx } from "@qino/qino";
import { service as cmsTextService } from "@qino/qino/cms.text";

import { countMissing, inNs, key, missing, targets, textsOf } from "./plugin.ts";

import type { Node } from "@qino/qino/cms";

function matchCase(translated: string, original: string) {
  if (!translated || !original) return translated;
  const first = original[0];
  if (first === first.toUpperCase() && first !== first.toLowerCase()) return translated[0].toUpperCase() + translated.slice(1);
  if (first === first.toLowerCase() && first !== first.toUpperCase()) return translated[0].toLowerCase() + translated.slice(1);
  return translated;
}

export default async function api(node: Node, vars: any): Promise<any> {
  const ctx = getCtx();
  if (await node.access() < 2) return false;

  const db = node.app.db;
  const languages = node.app.languages, langs = languages.all;

  // a translation: stored, or removed when empty
  const setText = (hash: string, namespace: string, lang: string, text: string) => db.transaction(async () => {
    await db.exec`DELETE FROM smalltext_lang WHERE hash = ${hash} AND namespace = ${namespace} AND lang = ${lang}`;
    if (text) await db.table("smalltext_lang").insert({ hash, namespace, lang, text });
  });

  // what `rows` lack, machine-translated from the English; how many were added
  const translate = async (rows: any[]) => {
    const svc = cmsTextService(ctx), texts = await textsOf(node.app, rows);
    let count = 0;
    try {
      for (const row of rows) {
        const has = texts.get(key(row)) ?? {};
        const source = has.en?.trim() ? has.en : row.original;
        const open = targets(node.app).filter((lang) => !has[lang]?.trim());
        const added = await Promise.all(open.map((lang) => svc.transl(source, lang, "en")));
        for (const [i, lang] of open.entries()) {
          const text = matchCase(added[i] || "", source);
          if (!text) continue;
          await setText(row.hash, row.namespace, lang, text);
          count++;
        }
      }
    } finally { languages.clear(); } // also what was added before a failure
    return count;
  };

  // the bulk actions hold for the namespace filter `vars.ns`
  if ("count_clean" in vars) {
    await db.exec`UPDATE smalltext SET count = 0 WHERE ${inNs(vars.ns)}`;
    return true;
  }

  if ("delete_not_used" in vars) {
    await db.exec`DELETE FROM smalltext WHERE ${inNs(vars.ns)} AND count = 0 AND NOT EXISTS (SELECT 1 FROM smalltext_lang l
      WHERE l.hash = smalltext.hash AND l.namespace = smalltext.namespace)`;
    languages.clear();
    return true;
  }

  if ("toggle_counter" in vars) {
    await node.app.settings.core.smalltext.counter(vars.toggle_counter ? "1" : "");
    return true;
  }

  if ("save_lang" in vars) {
    const { hash, ns, lang, value } = vars.save_lang;
    if (!langs.includes(String(lang))) return false;
    await setText(String(hash), String(ns), String(lang), String(value));
    languages.clear();
    return { missing: await countMissing(node.app, vars.ns) };
  }

  if ("translate_untranslated" in vars) {
    const rows = await db.query`SELECT s.hash, s.namespace, s.original FROM smalltext s WHERE ${inNs(vars.ns)} AND ${missing(targets(node.app))}`;
    return { translated: await translate(rows) };
  }

  if ("delete_entry" in vars) {
    const { hash, ns } = vars.delete_entry;
    await db.transaction(async () => {
      await db.exec`DELETE FROM smalltext_lang WHERE hash = ${String(hash)} AND namespace = ${String(ns)}`;
      await db.table("smalltext").delete({ hash: String(hash), namespace: String(ns) });
    });
    languages.clear();
    return true;
  }

  if ("translate_entry" in vars) {
    const { hash, ns } = vars.translate_entry;
    const row = await db.row`SELECT hash, namespace, original FROM smalltext WHERE hash = ${String(hash)} AND namespace = ${String(ns)}`;
    if (!row) return false;
    return { translated: await translate([row]) };
  }

  return false;
}
