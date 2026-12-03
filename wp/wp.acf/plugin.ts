import { Access, s } from "@qino/qino";

import dbSchema from "./dbschema.json" with { type: "json" };
import { getPageFields, parseFields, saveFieldGroup, setPageFields } from "./mod.ts";

import type { ApiTree, App, Ctx } from "@qino/qino";

export { dbSchema };

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.db.on("table:delete-after", async (e: { table: { name: string }; id: unknown }) => {
    if (e.table.name !== "page") return;
    const pageId = Number(e.id);
    if (Number.isSafeInteger(pageId) && pageId > 0) {
      await app.db.exec`DELETE FROM wp_field_value WHERE page_id = ${pageId}`.catch(() => {});
    }
  }, { signal });
}

export const api: ApiTree = {
  groups: {
    get: {
      description: "List custom field groups",
      access: Access.PUBLIC,
      execute: (_args: unknown, ctx: Ctx) => ctx.app.db.query`SELECT * FROM wp_field_group ORDER BY title`,
    },
    post: {
      description: "Create or update a custom field group",
      access: Access.SUPERUSER,
      input: s.object({ slug: s.string(), title: s.string(), fields_json: s.string() }),
      execute: async ({ slug, title, fields_json }: { slug: string; title: string; fields_json: string }, ctx: Ctx) => {
        await saveFieldGroup(ctx.app, slug, title, parseFields(fields_json));
        return { ok: true };
      },
    },
  },
  values: {
    ":pageId": {
      paramSchema: s.number(),
      get: {
        description: "Read custom field values for a page and group",
        access: Access.PUBLIC,
        input: s.object({ group: s.string() }),
        execute: ({ pageId, group }: { pageId: number; group: string }, ctx: Ctx) => getPageFields(ctx.app, pageId, group),
      },
      put: {
        description: "Save custom field values for a page and group",
        access: Access.SUPERUSER,
        input: s.object({ group: s.string(), values: s.record(s.string()) }),
        execute: async ({ pageId, group, values }: { pageId: number; group: string; values: Record<string, string> }, ctx: Ctx) => {
          await setPageFields(ctx.app, pageId, group, values);
          return { ok: true };
        },
      },
    },
  },
};
