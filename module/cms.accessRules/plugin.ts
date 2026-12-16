import { sql } from "@qino/qino";
import { cms } from "@qino/qino/cms";

import { standards } from "./lib/standards.ts";

import type { App, Usr } from "@qino/qino";

export const dbSchema = {
  properties: {
    cms_module_access_grp: {
      additionalProperties: {
        properties: {
          module: {
            type: "string",
            maxLength: 127,
            "x-index": "primary",
            "x-qg-parent": "module",
            "x-qg-on-parent-delete": "cascade",
          },
          grp_id: {
            type: "integer",
            "x-index": "primary",
            "x-qg-parent": "grp",
            "x-qg-on-parent-delete": "cascade",
          },
          access: {
            type: "integer",
            minimum: 0,
            maximum: 3,
            default: 0,
          },
        },
        required: ["module", "grp_id", "access"],
      },
    },
  },
};

/** What cms.accessRules says about the module for a user (or guest); undefined = nothing.
 *  module.cms_access is the default (0 = off), without it the module's `own` level. A group override
 *  replaces it, capped by the group's cms_access. The most permissive group wins. */
async function moduleCap(app: App, module: string, own: number, user?: Usr | null) {
  const std = (await standards(app)).get(module); // undefined = no rule
  const base = std ?? own;
  const grps = user ? (await user.grps?.() ?? []).map(Number).filter(Boolean) : [];
  let cap = std; // the default applies to everyone, groups can only improve on it
  if (grps.length) {
    const rows = await app.db.query`
      SELECT grp.cms_access AS cap, mag.access AS override
      FROM grp LEFT JOIN cms_module_access_grp mag ON mag.grp_id = grp.id AND mag.module = ${module}
      WHERE ${sql.in("grp.id", grps)}`;
    for (const r of rows) {
      const g = Number(r.cap) || 0; // 0/null = group irrelevant for the module axis
      if (!g) continue;
      const perGroup = Math.min(g, r.override == null ? base : Number(r.override));
      cap = cap === undefined ? perGroup : Math.max(cap, perGroup);
    }
  }
  return cap;
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  // set, not only lowered: a rule may also open a module that closes itself
  cms(app).on("module:access", async (e) => {
    if (e.user?.superuser) return;
    e.access = await moduleCap(app, String(e.module), e.access, e.user) ?? e.access;
  }, { signal });
}
