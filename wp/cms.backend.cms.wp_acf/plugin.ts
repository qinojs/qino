import { html, unixTime } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import { expand, matches, validate, valueFields } from "../wp.acf/fields.ts";
import { fromMeta, optionMeta, toMeta } from "../wp.acf/meta.ts";
import { importDefinitions, optionStorage } from "../wp.acf/mod.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Definition, Values } from "../wp.acf/mod.ts";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Custom Fields (ACF)", de: "Custom Fields (ACF)" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Values }) {
  const { app } = node;
  const { db } = app;
  const t = app.t.in(name);
  const token = node.cms.formFields(node);
  const search = app.modules.get("cms.frontend.search") ? html` data-user-search="${node.id}"` : "";
  const library = ctx.user?.superuser && app.modules.get("wp.media") ? html` data-media-library` : "";
  let notice = html``;
  let active = String(ctx.req.query.group ?? "");
  try {
    if (typeof vars.json === "string") {
      const saved = await importDefinitions(app, vars.json);
      active = saved[0]?.key ?? "";
      notice = await html.async`<u2-alert open variant=success>${t`Changes saved`} (${saved.length})</u2-alert>`;
    }
    if (typeof vars.remove === "string") {
      const slug = vars.remove;
      await db.transaction(async () => {
        await db.table("wp_field_value").deleteWhere({ group_slug: slug });
        await db.table("wp_field_group").deleteWhere({ slug });
      });
      active = "";
    }
  } catch (error) {
    notice = html`<u2-alert open variant=error>${String(error)}</u2-alert>`;
  }

  const rows = await db.query`SELECT id, slug, fields_json, options_json FROM wp_field_group ORDER BY title`;
  const items: Definition[] = rows.map(row => JSON.parse(String(row.fields_json)));
  if (typeof vars.activate === "string" || typeof vars.deactivate === "string") {
    try {
      const enabled = typeof vars.activate === "string";
      const selected = JSON.parse(String(enabled ? vars.activate : vars.deactivate));
      if (!Array.isArray(selected)) throw new Error("Invalid selection");
      const keys = new Set(selected);
      const changes = items.flatMap((item, i) => keys.has(item.key) && (item.active !== false) !== enabled ? [{ item, id: rows[i].id }] : []);
      await db.transaction(async () => {
        for (const { item, id } of changes) {
          await db.table("wp_field_group").update(id, {
            fields_json: JSON.stringify({ ...item, active: enabled }), updated: unixTime(),
          });
        }
      });
      for (const { item } of changes) item.active = enabled;
      notice = await html.async`<u2-alert open variant=success>${t`Changes saved`} (${changes.length})</u2-alert>`;
    } catch (error) {
      notice = html`<u2-alert open variant=error>${String(error)}</u2-alert>`;
    }
  }
  const pages = items.filter(item => item.key.startsWith("ui_options_page_") && item.active !== false);
  const page = pages.find(item => item.key === (vars.page ?? ctx.req.query.options));
  const base = await node.url();
  const links = pages.map(p => html`<a href="${backend.toUrl(base, { options: p.key })}">${p.title}</a>`);
  if (page) {
    const groups = expand(items).filter(g => g.location?.length && matches(g.location, { options_page: page.menu_slug }));
    const storage = optionStorage(page.post_id);
    const prefix = storage + "_";
    const options = new Map(rows.map(row => [String(row.slug), { id: row.id, data: JSON.parse(String(row.options_json)) }]));
    const current = (key: string): Values => options.get(key)!.data[storage] ?? {};
    if (typeof vars.acf === "string" || typeof vars.wpOptions === "string" || groups.some(g => typeof vars[g.key] === "string")) {
      try {
        const meta = typeof vars.wpOptions === "string" ? optionMeta(vars.wpOptions, prefix) : null;
        const changes = new Map<string, Values>();
        for (const group of groups) {
          const submitted = group.key === vars.group ? vars.acf : vars[group.key];
          if (!meta && typeof submitted !== "string") continue;
          const fields = valueFields(group.fields).filter(f => f.name && (!meta || meta["_" + prefix + f.name] === f.key));
          const input = meta ? fromMeta(fields, meta, prefix) : JSON.parse(String(submitted));
          if (meta && !Object.keys(input).length) continue;
          const values = meta ? { ...current(group.key), ...input }
            : Object.fromEntries(fields.filter(f => Object.hasOwn(input, f.name)).map(f => [f.name, input[f.name]]));
          validate(group.fields, values);
          changes.set(group.key, { ...options.get(group.key)!.data, [storage]: values });
        }
        if (!changes.size) throw new Error("No matching ACF fields found for this options page");
        await db.transaction(async () => {
          for (const [key, data] of changes) {
            await db.table("wp_field_group").update(options.get(key)!.id, { options_json: JSON.stringify(data) });
          }
        });
        for (const [key, data] of changes) options.get(key)!.data = data;
        notice = await html.async`<u2-alert open variant=success>${t`Changes saved`}</u2-alert>`;
      } catch (error) {
        notice = html`<u2-alert open variant=error>${String(error)}</u2-alert>`;
      }
    }
    const meta: Values = Object.create(null);
    for (const group of groups) toMeta(group.fields, current(group.key), prefix, meta);
    const exported = Object.entries(meta).map(([option_name, option_value]) => ({ option_name, option_value }));
    return html.async`<div class="u2-stack wp-split wp-acf-admin"${library}${search}><nav class=wp-tabs><a href="${base}">${t`Field Groups`}</a>${links}</nav>
      <h2>${page.title}</h2>${notice}
      ${!groups.length ? html.async`<p>${t`No field groups assigned to this options page.`}</p>` : html.async`
      <form method=post class=u2-stack>${token}
        <input type=hidden name=page value="${page.key}">
        ${groups.map(group => html`<section class=u2-card>
          <h3 class=-head>${group.title}</h3>
          <wp-acf-fields class="-body u2-stack" name="${group.key}"${ctx.user?.superuser && app.modules.get("wp.taxonomy") ? html` data-create-terms` : ""} data-group="${JSON.stringify(group)}" data-values="${JSON.stringify(current(group.key))}"></wp-acf-fields>
        </section>`)}
        <div><button>${page.update_button || t`Save Changes`}</button></div>
      </form>
      <details class=u2-card>
        <summary class=-head>${t`Import / Export option values`} · WP-CLI</summary>
        <form method=post class="-body u2-stack">${token}
          <input type=hidden name=page value="${page.key}">
          <wp-acf-options data-options="${JSON.stringify(exported)}" data-prefix="${prefix}"></wp-acf-options>
        </form>
      </details>`}
    </div>`;
  }
  return html.async`<div class="wp-split wp-acf-admin"${library}${search}>${notice}
    <form method=post>${token}
      <wp-acf-builder class=u2-stack data-base="${base}" data-items="${JSON.stringify(items)}" data-active="${active}"></wp-acf-builder>
    </form>
  </div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const count = await app.db.one`SELECT count(*) FROM wp_field_group WHERE slug LIKE ${"group_%"}`;
  return html.async`<div class=-body><b>${Number(count)}</b> ${app.t`field groups`}</div>`;
}

export const cms = { node: { access: 1, render, js: ["pub/main.mjs"], css: ["pub/main.css"] } };
