import { Access, s } from "@qino/qino";
import { cms } from "@qino/qino/cms";

import dbSchema from "./dbschema.json" with { type: "json" };
import { getPageFields, parseFields, saveFieldGroup, setPageFields } from "./mod.ts";

import type { ApiTree, Ctx } from "@qino/qino";

export { dbSchema };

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
        guard: async ({ pageId }: Record<string, unknown>, ctx: Ctx) => (await cms(ctx.app).node(Number(pageId))).isReadable(),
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
