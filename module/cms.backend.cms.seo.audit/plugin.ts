import { getCtx, html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { rankingOpportunities } from "@qino/qino/seo";

import { runSiteAudit } from "./audit.ts";
import { render as renderAudit } from "./render.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Audit", de: "Audit" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const [blocked, opps] = await Promise.all([
    app.settings.seo.blockIndexing,
    rankingOpportunities(app).catch(() => []),
  ]);
  return app.t.with(name, () => html.async`<div class=-body>
    ${blocked ? html.async`<div>⚠ ${app.t`Staging mode active`}</div>` : html.async`<div>✓ ${app.t`Indexing allowed`}</div>`}
    <div><b>${opps.length}</b> ${app.t`Ranking quick wins`}</div>
  </div>`);
}

async function api(node: Node, vars: Record<string, unknown>) {
  const ctx = getCtx();
  const lang = typeof vars.lang === "string" && vars.lang ? vars.lang : ctx.lang;
  return await runSiteAudit(node.app, ctx.req.url.origin + ctx.req.appUrl, lang);
}

const render = (node: Node, args: { ctx: Ctx }) => node.app.t.with(name, () => renderAudit(node, args));

export const cms = {
  node: {
    access: 1,
    css: ["pub/main.css"],
    render,
    api,
  },
};
