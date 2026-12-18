import { getCtx, html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import { runSeoInsights } from "./insights.ts";
import { render as renderInsights } from "./render.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Insights", de: "Auswertung" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const report = await runSeoInsights(app, { days: 7 });
  const k = report.kpis;
  return app.t.with(name, () => html.async`<div class=-body>
    <div><b>${k.externalVisits}</b> ${app.t`External referrals`} (7 d)${k.aiVisits ? html.async` · <b>${k.aiVisits}</b> AI` : ""}</div>
    <div><b>${k.notFoundHits}</b> ${app.t`Relevant 404s`}</div>
  </div>`);
}

async function api(node: Node, vars: Record<string, unknown>) {
  const ctx = getCtx();
  const days = Number(vars.days) || 30;
  return await runSeoInsights(node.app, { days, host: ctx.req.url.hostname, appUrl: ctx.req.appUrl });
}

const render = (node: Node, args: { ctx: Ctx }) => node.app.t.with(name, () => renderInsights(node, args));

export const cms = {
  node: {
    access: 1,
    css: ["pub/main.css"],
    render,
    api,
  },
};
