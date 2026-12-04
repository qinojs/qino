import { html } from "@qino/qino";

import dbSchema from "./dbschema.json" with { type: "json" };

import type { Ctx, Row } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export { dbSchema };

const KINDS = [
  {
    key: "like",
    label: "Helpful",
    svg: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>`,
  },
  {
    key: "love",
    label: "Appreciate",
    svg: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>`,
  },
  {
    key: "bookmark",
    label: "Inspiring",
    svg: `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  },
] as const;

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db } = node.app;
  const t = node.app.t.in("cms.cont.wp.reactions");
  const page = await node.page();

  if (vars.wp_react && typeof vars.wp_react === "string") {
    const kind = vars.wp_react;
    const valid = KINDS.some((k) => k.key === kind);
    const sessKey = `${page.id}_${kind}`;
    if (valid) {
      const already = Boolean(ctx.sess?.data.wpReact[sessKey]());
      if (already) {
        await db.exec`UPDATE wp_reaction SET count = CASE WHEN count > 0 THEN count - 1 ELSE 0 END WHERE page_id = ${page.id} AND kind = ${kind}`;
        if (ctx.sess) ctx.sess.data.wpReact[sessKey](false);
      } else {
        const exists = await db.one`SELECT 1 FROM wp_reaction WHERE page_id = ${page.id} AND kind = ${kind}`;
        if (exists) await db.exec`UPDATE wp_reaction SET count = count + 1 WHERE page_id = ${page.id} AND kind = ${kind}`;
        else await db.exec`INSERT INTO wp_reaction (page_id, kind, count) VALUES (${page.id}, ${kind}, ${1})`;
        if (ctx.sess) ctx.sess.data.wpReact[sessKey](true);
      }
    }
  }

  const rows = await db.query<Row>`SELECT kind, count FROM wp_reaction WHERE page_id = ${page.id}`;
  const map = new Map(rows.map((r) => [String(r.kind), Number(r.count)]));
  const labels = await Promise.all(KINDS.map((k) => t`${k.label}`));

  return html`<form method=post class="wp-reactions u2-width">${node.cms.formFields(node)}
    ${KINDS.map((k, i) => {
      const reacted = Boolean(ctx.sess?.data.wpReact[`${page.id}_${k.key}`]());
      return html`<button name=wp_react value="${k.key}"${reacted ? html` aria-pressed=true` : ""}>${html.raw(k.svg)}<span>${labels[i]}</span><span class=-count>${map.get(k.key) ?? 0}</span></button>`;
    })}
  </form>`;
}

export const cms = {
  node: {
    render,
    css: ["pub/main.css"],
  },
};
