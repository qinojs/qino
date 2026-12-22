import { Access, s } from "@qino/qino";
import { cms } from "@qino/qino/cms";

import dbSchema from "./dbschema.json" with { type: "json" };
import { assignTerm, ensureTerm, relatedPageIds, termsOfPage, unassignTerm } from "./mod.ts";

import type { ApiTree, Ctx } from "@qino/qino";

export { dbSchema };

const readable = async ({ pageId }: Record<string, unknown>, ctx: Ctx) => (await cms(ctx.app).node(Number(pageId))).isReadable();

export const api: ApiTree = {
  terms: {
    get: {
      description: "List terms with usage counts",
      access: Access.PUBLIC,
      input: s.object({ taxonomy: s.optional(s.string()) }),
      execute: ({ taxonomy }: { taxonomy?: string }, ctx: Ctx) => taxonomy
        ? ctx.app.db.query`SELECT t.*, (SELECT COUNT(*) FROM wp_term_node tn WHERE tn.term_id = t.id) AS count
            FROM wp_term t WHERE t.taxonomy = ${taxonomy} ORDER BY t.sort, t.name`
        : ctx.app.db.query`SELECT t.*, (SELECT COUNT(*) FROM wp_term_node tn WHERE tn.term_id = t.id) AS count
            FROM wp_term t ORDER BY t.taxonomy, t.sort, t.name`,
    },
    post: {
      description: "Create a taxonomy term",
      access: Access.SUPERUSER,
      input: s.object({
        taxonomy: s.string(),
        name: s.string(),
        slug: s.optional(s.string()),
        description: s.optional(s.string()),
        parent_id: s.optional(s.number()),
      }),
      execute: async ({ taxonomy, name, slug, description, parent_id }: { taxonomy: string; name: string; slug?: string; description?: string; parent_id?: number }, ctx: Ctx) => ({
        id: await ensureTerm(ctx.app, taxonomy, name, { slug, description, parentId: parent_id }),
      }),
    },
    ":id": {
      paramSchema: s.number(),
      delete: {
        description: "Delete a term and its page assignments",
        access: Access.SUPERUSER,
        execute: async ({ id }: { id: number }, ctx: Ctx) => {
          await ctx.app.db.table("wp_term").delete(id); // cascades to wp_term_node
          return { ok: true };
        },
      },
    },
  },
  page: {
    ":pageId": {
      paramSchema: s.number(),
      get: {
        description: "List terms assigned to a page",
        access: Access.PUBLIC,
        guard: readable,
        execute: ({ pageId }: { pageId: number }, ctx: Ctx) => termsOfPage(ctx.app, pageId),
      },
      post: {
        description: "Assign a term to a page",
        access: Access.SUPERUSER,
        input: s.object({ term_id: s.number() }),
        execute: async ({ pageId, term_id }: { pageId: number; term_id: number }, ctx: Ctx) => {
          await assignTerm(ctx.app, pageId, term_id);
          return { ok: true };
        },
      },
      delete: {
        description: "Unassign a term from a page",
        access: Access.SUPERUSER,
        input: s.object({ term_id: s.number() }),
        execute: async ({ pageId, term_id }: { pageId: number; term_id: number }, ctx: Ctx) => {
          await unassignTerm(ctx.app, pageId, term_id);
          return { ok: true };
        },
      },
      related: {
        get: {
          description: "List related page IDs sharing terms with this page",
          access: Access.PUBLIC,
          guard: readable,
          execute: async ({ pageId }: { pageId: number }, ctx: Ctx) => {
            const ids = await relatedPageIds(ctx.app, pageId);
            const shown = await Promise.all(ids.map((id) => readable({ pageId: id }, ctx)));
            return ids.filter((_, i) => shown[i]);
          },
        },
      },
    },
  },
};
