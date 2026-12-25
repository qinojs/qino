import { Access, ApiError, errMsg, s, unixTime } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";

import { expand, fieldChanges, loadTerms, matches, saveRelationships, saveTerms } from "./fields.ts";
import { definitions, getPageFields, importDefinitions, parseDefinitions, setPageFields } from "./mod.ts";

import type { ApiTree, App, Ctx } from "@qino/qino";
import type { Values } from "./mod.ts";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };

export function init(app: App, { signal }: { signal: AbortSignal }) {
  app.on("html-ready", ({ ctx }) => {
    if (!ctx.user) return;
    const { mainNode, editmode } = cmsCtx(ctx);
    if (!editmode || !mainNode?.exists() || mainNode.vs.module === "cms.layout.backend") return;
    ctx.res.html.jsData.wpAcf = {
      pageId: mainNode.id, users: !!app.modules.get("cms.frontend.search"),
      createTerms: !!ctx.user.superuser && !!app.modules.get("wp.taxonomy"),
      media: !!ctx.user.superuser && !!app.modules.get("wp.media"),
    };
    ctx.res.html.scripts.add(ctx.req.moduleUrl + "wp.acf/pub/page.mjs");
  }, { signal });
}

async function editor(ctx: Ctx, pageId: number) {
  const { app } = ctx;
  const page = await cms(app).node(pageId);
  const [items, rows, terms] = await Promise.all([
    definitions(app),
    app.db.query`SELECT p.post_type, EXISTS (SELECT 1 FROM page child WHERE child.basis = n.id AND child.type = ${"p"}) AS has_children, v.group_slug, v.field_key, v.value FROM page n
      LEFT JOIN wp_acf_post p ON p.page_id = n.id LEFT JOIN wp_field_value v ON v.page_id = n.id WHERE n.id = ${pageId}`,
    app.modules.get("wp.taxonomy")
      ? app.db.query`SELECT t.id, t.taxonomy, t.slug FROM wp_term t JOIN wp_term_node n ON n.term_id = t.id WHERE n.page_id = ${pageId} ORDER BY t.sort, t.name`
      : [],
  ]);
  const type = String(rows[0]?.post_type || (page.vs.visible ? "page" : "post"));
  const context = {
    post_type: type, [type === "page" ? "page" : "post"]: pageId, page_parent: page.vs.basis,
    page_type: [
      ...(pageId === 1 ? ["front_page"] : []),
      pageId === 1 || page.vs.basis === 1 ? "top_level" : "child",
      ...(Number(rows[0]?.has_children) ? ["parent"] : []),
    ],
    post_status: !page.vs.access ? "draft" : Number(page.vs.online_start) > unixTime() ? "future" : "publish",
    page_template: [page.vs.module, "default"], post_template: [page.vs.module, "default"],
    post_taxonomy: terms.map(t => (t.taxonomy === "tag" ? "post_tag" : t.taxonomy) + ":" + t.slug),
    post_category: terms.filter(t => t.taxonomy === "category").map(t => "category:" + t.slug),
    current_user: ["logged_in", "viewing_front"],
    current_user_role: ctx.user?.superuser ? "administrator" : "editor",
  };
  const groups = expand(items).filter(g => matches(g.location, context)).map(group => {
    const values = Object.fromEntries(rows.filter(r => r.group_slug === group.key).map(r => [r.field_key, JSON.parse(String(r.value))]));
    if (app.modules.get("wp.taxonomy")) loadTerms(group.fields, values, terms);
    return { group, values };
  });
  return { items, groups };
}

async function canEdit({ pageId }: Record<string, unknown>, ctx: Ctx) {
  return await (await cms(ctx.app).node(Number(pageId))).access() > 1;
}

async function save(ctx: Ctx, pageId: number, changes: Record<string, Values>) {
  const { items, groups } = await editor(ctx, pageId);
  const updates = Object.entries(changes).map(([key, values]) => {
    const match = groups.find(item => item.group.key === key);
    if (!match) throw new ApiError(422, "Field group does not apply here");
    const fields = match.group.fields;
    const next = fieldChanges(ctx, fields, match.values, values);
    return { key, fields, current: match.values, next };
  });
  await ctx.app.db.transaction(async () => {
    await saveTerms(ctx, pageId, updates);
    for (const { key, next } of updates) await setPageFields(ctx.app, pageId, key, next);
    await saveRelationships(ctx, pageId, items, updates);
  });
  return { ok: true };
}

export const api: ApiTree = {
  groups: {
    get: {
      description: "Export ACF definitions",
      access: Access.SUPERUSER,
      execute: (_args: unknown, ctx: Ctx) => definitions(ctx.app),
    },
    post: {
      description: "Import ACF JSON",
      access: Access.SUPERUSER,
      input: s.object({ json: s.string() }),
      execute: ({ json }: { json: string }, ctx: Ctx) => {
        let items;
        try { items = parseDefinitions(json); } catch (e) { throw new ApiError(422, errMsg(e)); }
        return importDefinitions(ctx.app, items);
      },
    },
  },
  editor: {
    ":pageId": {
      paramSchema: s.number(),
      get: {
        description: "Edit matching field groups",
        access: Access.USER,
        guard: canEdit,
        execute: async ({ pageId }: { pageId: number }, ctx: Ctx) => (await editor(ctx, pageId)).groups,
      },
      put: {
        description: "Update assigned field groups together",
        access: Access.USER,
        guard: canEdit,
        input: s.object({ groups: s.record(s.record(s.any())) }),
        execute: ({ pageId, groups }: { pageId: number; groups: Record<string, Values> }, ctx: Ctx) => save(ctx, pageId, groups),
      },
    },
  },
  values: {
    ":pageId": {
      paramSchema: s.number(),
      get: {
        description: "Read custom field values for a page and group",
        access: Access.USER,
        query: s.object({ group: s.string() }),
        guard: canEdit,
        execute: ({ pageId, group }: { pageId: number; group: string }, ctx: Ctx) => getPageFields(ctx.app, pageId, group),
      },
      put: {
        description: "Save custom field values for a page and group",
        access: Access.USER,
        guard: canEdit,
        input: s.object({ group: s.string(), values: s.record(s.any()) }),
        execute: ({ pageId, group, values }: { pageId: number; group: string; values: Values }, ctx: Ctx) =>
          save(ctx, pageId, { [group]: values }),
      },
    },
  },
};
