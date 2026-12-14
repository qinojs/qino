import { Ctx, hee, requestStorage, sql } from "@qino/qino";
import { cms } from "@qino/qino/cms";

import { expand, fieldTaxonomies, valueFields } from "../wp.acf/fields.ts";
import { serialize, toMeta } from "../wp.acf/meta.ts";
import { definitions } from "../wp.acf/mod.ts";
import { taxonomySlug } from "../wp.acf/pub/rules.mjs";

import type { App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Values } from "../wp.acf/mod.ts";

const cdata = (value: unknown) => "<![CDATA[" + String(value ?? "").replaceAll("]]>", "]]]]><![CDATA[>") + "]]>";

/** Export only pages with ACF data. Import as drafts so the destination can review IDs and templates. */
export async function exportAcfWxr(app: App, lang = app.languages.def) {
  const url = await app.url();
  const creator = new URL(url).hostname;
  const defs = await definitions(app);
  const groups = expand(defs);
  const taxonomies = fieldTaxonomies(groups.flatMap(group => group.fields));
  const extra = taxonomies.size ? sql`OR t.taxonomy IN (${sql.join([...taxonomies.keys()].map(name => sql`${name}`), ", ")})` : sql``;
  taxonomies.set("tag", "post_tag");
  for (const def of defs) {
    if (def.key.startsWith("taxonomy_") && def.taxonomy) taxonomies.set(taxonomySlug(String(def.taxonomy)), String(def.taxonomy));
  }
  const assignments = app.modules.get("wp.taxonomy") ? sql`UNION ALL
    SELECT n.page_id, t.taxonomy, t.slug, t.name, NULL, t.id FROM wp_term t
    LEFT JOIN wp_term_node n ON t.id = n.term_id AND EXISTS (SELECT 1 FROM wp_field_value v WHERE v.page_id = n.page_id)
    WHERE n.page_id IS NOT NULL ${extra}` : sql``;
  const records = await app.db.query`SELECT page_id, group_slug, field_key, value, NULL AS post_type, NULLIF(0, 0) AS term_id FROM wp_field_value
    UNION ALL SELECT page_id, NULL, NULL, NULL, post_type, NULL FROM wp_acf_post
    UNION ALL SELECT id, NULL, NULL, NULL, NULL, NULL FROM page WHERE module = ${"cms.cont.wp.acf"} ${assignments} ORDER BY page_id`;
  const types = new Map<number, string>();
  const byPage = new Map<number, string[]>();
  const terms = new Map<number, string>();
  const used = new Set<number>();
  const rows = records.filter(row => {
    if (row.term_id != null) {
      const id = Number(row.term_id);
      const taxonomy = taxonomies.get(String(row.group_slug)) ?? String(row.group_slug);
      const slug = String(row.field_key);
      const name = cdata(row.value);
      const ref = `<wp:term_id>${id}</wp:term_id>`;
      if (taxonomy === "category") terms.set(id, `<wp:category>${ref}<wp:category_nicename>${cdata(slug)}</wp:category_nicename><wp:cat_name>${name}</wp:cat_name></wp:category>`);
      else if (taxonomy === "post_tag") terms.set(id, `<wp:tag>${ref}<wp:tag_slug>${cdata(slug)}</wp:tag_slug><wp:tag_name>${name}</wp:tag_name></wp:tag>`);
      else terms.set(id, `<wp:term>${ref}<wp:term_taxonomy>${cdata(taxonomy)}</wp:term_taxonomy><wp:term_slug>${cdata(slug)}</wp:term_slug><wp:term_name>${name}</wp:term_name></wp:term>`);
      if (row.page_id == null) return false;
      used.add(id);
      const page = Number(row.page_id);
      const links = byPage.get(page) ?? [];
      links.push(`<category domain="${hee(taxonomy)}" nicename="${hee(slug)}">${name}</category>`);
      byPage.set(page, links);
      return false;
    }
    if (row.post_type == null) return true;
    types.set(Number(row.page_id), String(row.post_type));
    return false;
  });
  const items = [];
  const media = new Map<number, number>();
  const mediaIds = new Set<number>();
  function collect(fields: typeof groups[number]["fields"], values: Values) {
    for (const field of valueFields(fields)) {
      const val = values?.[field.name];
      if (!val) continue;
      for (const entry of Array.isArray(val) ? val : [val]) {
        if (field.type === "taxonomy") used.add(Number(entry));
        if (["file", "image", "gallery"].includes(field.type)) mediaIds.add(Number(entry));
        if (field.type === "icon_picker" && entry.type === "media_library") mediaIds.add(Number(entry.value));
        if (field.sub_fields) collect(field.sub_fields, entry);
        const layout = Object.values(field.layouts ?? {}).find(l => l.name === entry.acf_fc_layout);
        if (layout) collect(layout.sub_fields, entry);
      }
    }
  }
  for (const row of rows) {
    const group = groups.find(g => g.key === row.group_slug);
    if (group) collect(group.fields, { [String(row.field_key)]: JSON.parse(String(row.value)) });
  }
  const ids = [...mediaIds].filter(id => Number.isSafeInteger(id) && id > 0);
  if (ids.length) {
    const metadata = app.modules.get("wp.media");
    const files = await app.db.query`SELECT f.* ${metadata ? sql`, m.title, m.caption, m.description, m.alt` : sql``}
      FROM file f ${metadata ? sql`LEFT JOIN wp_file_meta m ON m.file_id = f.id` : sql``}
      WHERE (f.access = ${true} OR f.access IS NULL) AND f.size > 0 AND f.id IN (${sql.join(ids.map(id => sql`${id}`), ", ")})`;
    // A file can inherit access from a page. Check those files as a guest, even during an admin export.
    const inherited = files.filter(row => row.access == null);
    const readable = new Set<number>();
    if (inherited.length) {
      const guest = await Ctx.create(app, new Request(url), { appUrl: new URL(url).pathname });
      guest.sess = await app.sessions.load();
      guest.lang = lang;
      try {
        await requestStorage.run(guest, async () => {
          for (const row of inherited) {
            const file = await app.dbFiles.file(Number(row.id), row);
            if (await file.access()) readable.add(file.id);
          }
        });
      } finally {
        await guest.req.cleanup();
        await app.db.table("sess").delete(guest.sess.id);
      }
    }
    let next = rows.reduce((max, row) => Math.max(max, Number(row.page_id)), 0);
    for (const row of files) {
      if (row.access == null && !readable.has(Number(row.id))) continue;
      const file = await app.dbFiles.file(Number(row.id), row);
      const src = new URL(await file.url(), url).href;
      media.set(file.id, ++next);
      items.push(`<item><title>${cdata(row.title || file.name)}</title><dc:creator>${cdata(creator)}</dc:creator>
        <wp:post_id>${next}</wp:post_id><wp:post_type>attachment</wp:post_type><wp:status>inherit</wp:status>
        <content:encoded>${cdata(row.description)}</content:encoded><excerpt:encoded>${cdata(row.caption)}</excerpt:encoded>
        ${row.alt ? `<wp:postmeta><wp:meta_key>_wp_attachment_image_alt</wp:meta_key><wp:meta_value>${cdata(row.alt)}</wp:meta_value></wp:postmeta>` : ""}
        <wp:attachment_url>${cdata(src)}</wp:attachment_url></item>`);
    }
  }
  const pages = new Map<number, Node>();
  const blocks = new Map<number, { name: string; data: string; paired: boolean }>();
  const metadataByPage = new Map<number, Values>();
  for (const [id, entries] of Object.entries(Object.groupBy(rows, r => String(r.page_id)))) {
    const node = await cms(app).node(Number(id));
    if (!node.exists()) continue;
    const meta: Values = Object.create(null);
    for (const group of groups) {
      const fields = entries!.filter(r => r.group_slug === group.key);
      toMeta(group.fields, Object.fromEntries(fields.map(r => [r.field_key, JSON.parse(String(r.value))])), "", meta, media);
    }
    if (!Object.keys(meta).length && (node.vs.module !== "cms.cont.wp.acf" || !node.settings.block())) continue;
    const page = await node.page();
    if (node.vs.type === "p") {
      metadataByPage.set(page.id, meta);
    } else {
      if (node.vs.module !== "cms.cont.wp.acf" || !node.settings.block()) continue;
      const block = JSON.parse(node.settings.block());
      const attrs = block.blockName ? block.attrs : block;
      if (!/^acf\/[\w-]+$/.test(attrs?.name)) continue;
      const data = JSON.stringify(node.settings.usePostMeta() ? attrs : { ...attrs, data: meta }).replaceAll("--", "\\u002d\\u002d").replaceAll("<", "\\u003c").replaceAll(">", "\\u003e");
      blocks.set(node.id, { name: attrs.name, data, paired: !!block.blockName });
    }
    pages.set(page.id, page);
  }
  async function content(node: Node): Promise<string> {
    const block = blocks.get(node.id);
    if (block && !block.paired) return `<!-- wp:${block.name} ${block.data} /-->`;
    if (node.vs.module === "cms.cont.text") return await (await node.texts()).get("main")?.lang(lang).get() ?? "";
    const inner = (await Promise.all((await node.conts()).map(content))).join("\n");
    return block ? `<!-- wp:${block.name} ${block.data} -->${inner}<!-- /wp:${block.name} -->` : inner;
  }
  for (const page of pages.values()) {
    const meta = metadataByPage.get(page.id) ?? {};
    const type = types.get(page.id) ?? (page.vs.visible ? "page" : "post");
    const title = await (await page.title()).lang(lang).get();
    const slug = (await page.urlSeo(lang)).split("/").filter(Boolean).at(-1);
    const metadata = Object.entries(meta).map(([key, v]) => {
      const raw = v && typeof v === "object" ? serialize(v) : v;
      return `<wp:postmeta><wp:meta_key>${cdata(key)}</wp:meta_key><wp:meta_value>${cdata(raw)}</wp:meta_value></wp:postmeta>`;
    });
    items.push(`<item><title>${cdata(title)}</title><dc:creator>${cdata(creator)}</dc:creator><wp:post_id>${page.id}</wp:post_id>
      <wp:post_name>${cdata(slug)}</wp:post_name><wp:post_type>${cdata(type)}</wp:post_type>
      <wp:post_parent>${pages.has(Number(page.vs.basis)) ? Number(page.vs.basis) : 0}</wp:post_parent><wp:status>draft</wp:status>
      <content:encoded>${cdata(await content(page))}</content:encoded>
      ${byPage.get(page.id)?.join("\n") ?? ""}
      ${metadata.join("\n")}</item>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:wp="http://wordpress.org/export/1.2/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/">
<channel><title>ACF</title><link>${cdata(url)}</link><wp:wxr_version>1.2</wp:wxr_version>
<wp:base_site_url>${cdata(url)}</wp:base_site_url><wp:base_blog_url>${cdata(url)}</wp:base_blog_url>
${[...used].map(id => terms.get(id)).join("\n")}
${items.join("\n")}</channel></rss>`;
}
