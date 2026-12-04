import { html } from "@qino/qino";
import { jsonLd } from "@qino/qino/seo";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    showHome: { type: "boolean", default: true, description: "Include the root page as first crumb." },
    showCurrent: { type: "boolean", default: true, description: "Show the current page as last crumb." },
    separator: { type: "string", default: "/", description: "Separator shown between items." },
    schema: { type: "boolean", default: true, description: "Emit Schema.org BreadcrumbList JSON-LD." },
  },
};

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const page = await node.page();
  const showHome = node.settings.showHome() ?? true;
  const showCurrent = node.settings.showCurrent() ?? true;
  const sep = String(node.settings.separator() ?? "/");
  const emitSchema = node.settings.schema() ?? true;

  const chain: Node[] = [];
  let cur: Node | undefined = page;
  while (cur && cur.id > 0) {
    chain.unshift(cur);
    if (cur.id === 1) break;
    cur = await cur.parent();
  }

  const crumbs = chain.filter((n, idx) => {
    if (n.id === 1 && !showHome) return false;
    if (idx === chain.length - 1 && !showCurrent) return false;
    return true;
  });

  if (!crumbs.length) return html`<nav aria-label="Breadcrumb"></nav>`;

  const t = node.app.t.in("cms.cont.wp.breadcrumb");
  const homeLabel = await t`Home`;
  const origin = (await node.app.url().catch(() => ctx.req.url.origin + "/")).replace(/\/$/, "");
  const items = await Promise.all(crumbs.map(async (n, idx) => {
    const raw = (await n.showTitle()).plain();
    const title = n.id === 1
      ? (raw && raw.toLowerCase() !== "root" ? raw : homeLabel)
      : (raw || n.vs.name || `#${n.id}`);
    return {
      title,
      url: await n.url(),
      absUrl: origin + ctx.req.appUrl + await n.urlSeo(ctx.lang),
      current: idx === crumbs.length - 1 && n.id === page.id,
    };
  }));

  if (emitSchema) {
    jsonLd(ctx, {
      "@type": "BreadcrumbList",
      itemListElement: items.map((item, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: item.title,
        item: item.absUrl,
      })),
    });
  }

  return html`<u2-breadcrumb class="wp-breadcrumb u2-width" aria-label="Breadcrumb" style="--u2-breadcrumb-separator:'${sep.replace(/'/g, "\\'")}'">
    ${items.map((item) =>
      item.current
        ? html`<span aria-current=page>${item.title}</span>`
        : html`<a href="${item.url}">${item.title}</a>`
    )}
  </u2-breadcrumb>`;
}

export const cms = {
  node: {
    render,
    settingsSchema,
    css: ["pub/main.css"],
  },
};
