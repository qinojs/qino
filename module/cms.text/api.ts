import { s, Access, ApiError, NotFoundError, sql } from "@qino/qino";
import { AiError, translate } from "@qino/qino/ai";
import { cms, policyOf, sanitizeHtml } from "@qino/qino/cms";

import type { ApiTree, Params, Ctx } from "@qino/qino";
import type { TranslateInput } from "@qino/qino/ai";

class CmsTextService {
  #ctx: Ctx;

  constructor(ctx: Ctx) {
    this.#ctx = ctx;
  }

  get ctx(): Ctx { return this.#ctx; }
  get #app() { return this.#ctx.app; }

  /** Only configured language codes may reach the text table. "auto"/"clean" are internal source modes. */
  #lang(code: string, ...modes: string[]) {
    if (modes.includes(code) || this.#app.languages.all.includes(code)) return code;
    throw new ApiError(400, `Unknown language "${code}"`);
  }

  async textAccess(textId: number): Promise<this | undefined> {
    const pid = await this.#app.api.cms["node-id-from-txt-id"].get({}, { id: textId })
      .then(r => (r as { id: number } | undefined)?.id)
      .catch((e) => { if (!(e instanceof NotFoundError)) throw e; });
    if (!pid) return;
    const node = await cms(this.#app).node(pid);
    if (await node.access() >= 2) return this;
  }

  async get(textId: number) {
    if (!await this.textAccess(textId)) return false;
    const policy = policyOf(this.#app);
    const rows = await this.#app.db.query`SELECT lang, text FROM text_lang WHERE text_id = ${textId}`;
    const texts = new Map(rows.map((row) => [row.lang, row.text]));
    return this.#app.languages.all.map((lang) => {
      const text = texts.get(lang);
      return { lang, text: !text ? false : sanitizeHtml(String(text), policy) };
    });
  }

  async translate(textId: number, targetLang: string, sourceLang: string) {
    targetLang = this.#lang(targetLang);
    sourceLang = this.#lang(sourceLang);
    if (!await this.textAccess(textId)) throw new ApiError(403, "No access to this text");
    const input = String(await this.#app.db.one`SELECT text FROM text_lang WHERE text_id = ${textId} AND lang = ${sourceLang}` ?? "");
    if (!input.trim()) throw new ApiError(400, "Source text is empty");
    let output = await this.transl(input, targetLang, sourceLang, "html");
    if (!output) throw new ApiError(502, "Translation service returned nothing");

    if (/^[A-Z]/.test(input)) output = output.charAt(0).toUpperCase() + output.slice(1);

    await this.#app.dbTexts.text(textId).lang(targetLang).set(output); // drops the cached value too
    return true;
  }

  async translatePageAllLangs(pid: number, ifNeeded: boolean, subpages: boolean): Promise<{ count: number; fail: number }> {
    const stats = { count: 0, fail: 0 };
    for (const lang of this.#app.languages.all) {
      const result = await this.translatePage(pid, lang, "auto", ifNeeded, subpages);
      stats.count += result.count;
      stats.fail += result.fail;
    }
    return stats;
  }

  async translatePage(
    pid: number,
    targetLang: string,
    sourceLang = "auto",
    ifNeeded = true,
    subpages = false
  ): Promise<{ count: number; fail: number }> {
    targetLang = this.#lang(targetLang);
    sourceLang = this.#lang(sourceLang, "auto", "clean");
    const stats = { count: 0, fail: 0 };
    const done = await this.translateCont(pid, targetLang, sourceLang, ifNeeded);
    if (done === false) ++stats.fail;
    else stats.count += done;
    const node = await cms(this.#app).node(pid);
    const children = await node.children({ type: subpages ? "*" : "c" });
    for (const child of children.values()) {
      const result = await this.translatePage(child.id, targetLang, sourceLang, ifNeeded, subpages);
      stats.count += result.count;
      stats.fail += result.fail;
    }
    return stats;
  }

  async translateCont(pid: number, targetLang: string, sourceLang = "auto", ifNeeded = true): Promise<number | false> {
    const node = await cms(this.#app).node(pid);
    if (await node.access() < 2) return false;
    let count = 0;
    const title = await node.title();
    count += await this.translateText(title.id, targetLang, sourceLang, ifNeeded);
    for (const text of (await node.texts()).values()) {
      count += await this.translateText(text.id, targetLang, sourceLang, ifNeeded);
    }
    return count;
  }

  async translateText(textId: number, targetLang: string, sourceLang = "auto", ifNeeded = true): Promise<number> {
    const textEntry = this.#app.dbTexts.text(textId);

    if (ifNeeded && sourceLang !== "clean" && (await textEntry.lang(targetLang).get()).trim()) return 0;

    if (sourceLang === "auto") {
      sourceLang = "";
      for (const lang of this.#app.languages.all) {
        if (lang === targetLang) continue;
        const sourceText = await textEntry.lang(lang).get();
        if (sourceText.trim() === "") continue;
        sourceLang = lang;
      }
    }
    if (!sourceLang) return 0;

    let text: string;
    if (sourceLang === "clean") text = "";
    else {
      const sourceText = await textEntry.lang(sourceLang).get();
      const translated = await this.transl(sourceText, targetLang, sourceLang, "html");
      if (!translated) return 0;
      text = translated;
    }
    await textEntry.lang(targetLang).set(text);
    return 1;
  }

  /** Through ai: whichever translation service or chat model serves `translate` there. Plain text
   *  unless `format` says otherwise — an html translation escapes quotes as entities. */
  async transl(text: string, targetLang: string, sourceLang: string, format?: TranslateInput["format"]): Promise<string> {
    if (sourceLang && sourceLang === targetLang) return text; // nothing to translate
    if (!this.#app.modules.linked("ai")) throw new ApiError(501, "Translation needs the module ai");
    return translate(this.#app, { text, to: targetLang, from: sourceLang || undefined, format })
      .catch((e) => { throw e instanceof AiError ? new ApiError(e.status === 504 ? 504 : 502, e.message) : e; });
  }

  async history(textId: number, lang: string) {
    if (!await this.textAccess(textId)) return false;
    const SPACE = 0; // cms_vers::$space — cms.versions not ported yet
    const rows = await this.#app.db.query<{ text: string | null; log_id: number; log_time: number; email: string | null }>`
      SELECT text.text, log.id as log_id, log.time as log_time, usr.username as email
      FROM _vers_text_lang text
      LEFT JOIN log ON text._vers_log = log.id
      LEFT JOIN sess ON log.sess_id = sess.id
      LEFT JOIN usr ON sess.usr_id = usr.id
      WHERE
        text._vers_log <> 0
        AND text.text_id = ${textId}
        AND text.lang = ${lang}
        AND text._vers_space = ${SPACE}
      ORDER BY text._vers_log DESC
      LIMIT 100`;
    for (const row of rows) if (row.text) row.text = sanitizeHtml(row.text, policyOf(this.#app)); // dialog renders it via innerHTML
    return rows;
  }

  /** Per id that has text in some language: whether it has text in `lang` too. Ids with text nowhere are left out. */
  async isTranslated(textIds: number[], lang = this.ctx.lang) {
    const ids = textIds.map(Number).filter(Number.isFinite);
    if (!ids.length) return {};
    const rows = await this.#app.db.query<{ text_id: number; here: number }>`
      SELECT text_id, MAX(CASE WHEN lang = ${lang} THEN 1 ELSE 0 END) AS here FROM text_lang
      WHERE ${sql.in("text_id", ids)} AND text <> '' GROUP BY text_id`;
    return Object.fromEntries(rows.map(row => [row.text_id, !!Number(row.here)]));
  }
}

export const service = (ctx: Ctx): CmsTextService => new CmsTextService(ctx);

export const api: ApiTree = {
  text: {
    "are-translated": {
      get: {
        description: "Batch-check if texts are translated in a language: false where only other languages have text; ids with text nowhere are left out",
        // No per-id access check: signed-in users can see whether foreign text ids exist/are translated
        // (no content). Accepted; rate-limit later if needed.
        access: Access.USER,
        query: s.object({
          ids: s.string().describe("Underscore-separated text IDs"),
          lang: s.optional(s.string()).describe("Language code. Default: current language"),
        }),
        execute: ({ ids, lang }: Params, ctx: Ctx) => service(ctx).isTranslated(String(ids).split("_").map(Number), lang == null ? undefined : String(lang)),
      },
    },
    ":text": {
      paramSchema: s.number().describe("Text-ID"),
      get: {
        description: "Read text in all languages",
        access: Access.USER, // fine-grained check via textAccess() in execute
        execute: ({ text }: Params, ctx: Ctx) => service(ctx).get(Number(text)),
      },
      translate: {
        post: {
          description: "Translate text into a target language",
          access: Access.USER,
          input: s.object({
            targetLang: s.string().describe("Target language code, e.g. \"en\""),
            sourceLang: s.string().describe("Source language code, e.g. \"de\""),
          }),
          execute: ({ text, targetLang, sourceLang }: Params, ctx: Ctx) =>
            service(ctx).translate(Number(text), String(targetLang), String(sourceLang)),
        },
      },
      history: {
        get: {
          description: "Read text history for a language",
          access: Access.USER,
          query: s.object({ lang: s.string().describe("Language code, e.g. \"de\"") }),
          execute: ({ text, lang }: Params, ctx: Ctx) => service(ctx).history(Number(text), String(lang)),
        },
      },
    },
  },
  page: {
    ":page": {
      paramSchema: s.number().describe("Node id: a page, or a content block"),
      translate: {
        post: {
          description: "Translate all texts of a page/content into a target language",
          access: Access.USER,
          input: s.object({
            targetLang: s.string().describe("Target language code, e.g. \"en\""),
            sourceLang: s.optional(s.string()).describe("Source language code. Default: auto-detect"),
            ifNeeded: s.optional(s.boolean()).describe("Skip already translated texts"),
            subpages: s.optional(s.boolean()).describe("Include sub-pages"),
          }),
          execute: ({ page, targetLang, sourceLang, ifNeeded, subpages }: Params, ctx: Ctx) =>
            service(ctx).translatePage(Number(page), String(targetLang), String(sourceLang ?? "auto"), !!(ifNeeded ?? true), !!subpages),
        },
      },
      "translate-all-langs": {
        post: {
          description: "Translate a page/content into all languages",
          access: Access.USER,
          input: s.object({
            ifNeeded: s.optional(s.boolean()).describe("Skip already translated texts"),
            subpages: s.optional(s.boolean()).describe("Include sub-pages"),
          }),
          execute: ({ page, ifNeeded, subpages }: Params, ctx: Ctx) =>
            service(ctx).translatePageAllLangs(Number(page), !!(ifNeeded ?? true), !!subpages),
        },
      },
    },
  },
};
