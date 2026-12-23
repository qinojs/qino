import { nearRatio, videoEmbed } from "@qino/qino/cms.cont.video.embed";

import { settingId } from "./plugin.ts";

import type { App } from "@qino/qino";

const on = (value: unknown) => !!value && value !== "0" && value !== "false";

/** youtube2 and vimeo1 kept a link per language as text `__url` and the provider's own parameters as
 *  settings; cms.cont.video.embed has one link and its own settings. The first language with a link wins,
 *  others are logged. Before the rename, while the nodes still carry the legacy module name. */
export async function migrateVideo(app: App): Promise<void> {
  const nodes = await app.db.query`SELECT id, settings FROM page WHERE module IN ('cms.cont.video.youtube2', 'cms.cont.video.vimeo1')`;
  if (!nodes.length) return;
  const langsId = await settingId(app, ["core", "langs"]);
  const langs = String(langsId ? await app.db.one`SELECT value FROM qg_setting WHERE id = ${langsId}` ?? "" : "").split(",");
  const rank = (lang: unknown) => (langs.indexOf(String(lang)) + 1) || Infinity;
  for (const { id, settings } of nodes) {
    let old: Record<string, unknown> = {};
    try { old = JSON.parse(String(settings || "{}")); } catch { /* keep the empty defaults */ }
    const links = (await app.db.query`SELECT tl.lang, tl.text FROM page_text pt JOIN text_lang tl ON tl.text_id = pt.text_id
      WHERE pt.page_id = ${id} AND pt.name = ${"__url"} AND tl.text <> ''`).sort((a, b) => rank(a.lang) - rank(b.lang));
    let url = String(links[0]?.text ?? "").trim().replace(/^[\w-]{11}$/, "https://youtu.be/$&"); // youtube2 took a bare id too
    const link = URL.parse(url);
    for (const key of ["start", "end"]) if (link && old[key]) link.searchParams.set(key, String(old[key]));
    if (link) url = link.href;

    // PHP had asked for the format already, and today a private video gives no answer
    const height = Number(old._h2w) || Number(Object.values(old._ratio ?? {}).find(Boolean));
    const video = videoEmbed(url);
    const background = on(old.background); // Vimeo: plays silently, over and over, without controls
    const autoplay = background || on(old.autoplay);
    const now = {
      url,
      ...(video && height && { info: { link: video.link, ratio: nearRatio(1 / height), title: "" } }),
      ...(autoplay && { autoplay }),
      ...((background || on(old.mute) || on(old.muted)) && { muted: true }),
      ...((background || on(old.loop)) && { loop: true }),
      ...((background || old.controls === "0" || old.controls === false) && { controls: false }),
    };
    await app.db.exec`UPDATE page SET settings = ${JSON.stringify(now)} WHERE id = ${id}`;
    for (const { lang, text } of links) if (text !== links[0].text) console.log(`[migrate_from_php] video ${id}: ${lang} had its own link, ${text}`);
  }
  console.log(`[migrate_from_php] ${nodes.length} videos with one link and the settings of cms.cont.video.embed`);
}
