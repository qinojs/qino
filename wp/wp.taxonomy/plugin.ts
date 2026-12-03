import { Access, s } from "@qino/qino";

import dbSchema from "./dbschema.json" with { type: "json" };
import { assignTerm, ensureTerm, relatedPageIds, termsOfPage, unassignTerm } from "./mod.ts";

import type { ApiTree, App, Ctx } from "@qino/qino";

export { dbSchema };

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  // Clean up term links when a page is permanently deleted.
  app.db.on("table:delete-after", async (e: { table: { name: string }; id: unknown }) => {
    if (e.table.name !== "page") return;
    const pageId = Number(e.id);
    if (Number.isSafeInteger(pageId) && pageId > 0) {
      await app.db.exec`DELETE FROM wp_term_node WHERE page_id = ${pageId}`.catch(() => {});
    }
  }, { signal });
}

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
          await ctx.app.db.exec`DELETE FROM wp_term_node WHERE term_id = ${id}`;
          await ctx.app.db.exec`DELETE FROM wp_term WHERE id = ${id}`;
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
          execute: ({ pageId }: { pageId: number }, ctx: Ctx) => relatedPageIds(ctx.app, pageId),
        },
      },
    },
  },
};
