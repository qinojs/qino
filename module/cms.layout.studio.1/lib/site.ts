import { fs, unixTime } from "@qino/qino";
import { moduleTemplate } from "@qino/qino/cms.templateParser";

import { editable, filterCss } from "./css.ts";
import manifest from "../manifest.json" with { type: "json" };

import type { App } from "@qino/qino";

export const SITE_CSS = "/* Styles of this site: they come last and win. */\n";

/** The CMS links this file itself. Its history lives beside the file editor's other backups. */
export function site(app: App) {
  const mod = app.modules.get(manifest.name)!, editor = app.modules.get("fileEditor");
  const { css } = moduleTemplate(mod);
  const prefix = "fileEditorBackup_" + encodeURIComponent(css) + "_";
  const read = () => fs.text(css).catch(e => {
    if (e.code === "ENOENT" || e.name === "NotFound") return SITE_CSS;
    throw e;
  });
  // Never overwrite a developer's hand-written sheet.
  const source = (value: string) => {
    if (value === SITE_CSS) return "";
    try {
      const short = editable(value);
      if (filterCss(short) === value) return short;
    } catch { /* custom sheet */ }
  };
  return {
    async get() {
      const current = source(await read());
      if (current === undefined) return;
      const files = editor ? await fs.list(editor.tmp).catch(() => []) : [];
      const last = files.map(f => f.name).filter(n => n.startsWith(prefix) && /^\d+$/.test(n.slice(prefix.length))).sort().pop();
      const previous = last && source(await fs.text(editor!.tmp + last));
      return { current, previous };
    },

    async save(value: string, before: string, apply?: () => Promise<void>, sections?: number[]) {
      const next = value === "" ? SITE_CSS : filterCss(value, sections);
      const old = await read();
      if (typeof before !== "string" || source(old) !== before) throw Error("Site CSS changed. Reopen Studio.");
      if (next === old) return apply?.();
      if (!editor) throw Error("Missing file editor");
      await fs.mkdir(mod.data + "pub/");
      await fs.mkdir(editor.tmp);
      const tmp = await fs.tempFile({ dir: mod.data });
      try {
        await fs.write(tmp, next);
        await apply?.(); // no changes to the page for invalid or stale CSS
        await fs.write(editor.tmp + prefix + Date.now(), old, { createNew: true });
        await fs.rename(tmp, css);
      } finally { await fs.remove(tmp); }
      app.assetRev = Math.max(unixTime(), app.assetRev + 1);
    },
  };
}
