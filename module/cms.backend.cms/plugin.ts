import { html } from "@qino/qino";
import { backend, renderDashboard } from "@qino/qino/cms.backend";

import manifest from "./manifest.json" with { type: "json" };

import type { App, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

/** Linked CMS UI modules (cms.ui.*): the choices besides the default UI. */
const uis = (app: App) => app.modules.linked().map((m) => m.name).filter((n) => n.startsWith("cms.ui.")).sort();

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "CMS", de: "CMS" });
}

async function render(node: Node): Promise<HtmlString> {
  const app = node.app;
  const choices = uis(app);
  if (!choices.length) return renderDashboard(node); // nothing to choose
  const t = app.t;
  const active = String(await app.settings.cms.ui ?? "");
  return html.async`<div class=u2-flex>
  <div class=u2-card>
    <div class=-head>${t`User interface`}</div>
    <div class=-body>
      <select name=ui aria-label="${t`User interface`}">
        <option value="">${t`Default`}
        ${choices.map((n) => html`<option value="${n}" ${n === active ? "selected" : ""}>${n.slice("cms.ui.".length)}`)}
      </select>
    </div>
  </div>
  ${renderDashboard(node)}
</div>`;
}

async function api(node: Node, vars: Record<string, unknown>): Promise<unknown> {
  if (!("ui" in vars)) return false;
  const ui = String(vars.ui ?? "");
  if (ui && !uis(node.app).includes(ui)) throw new Error("Unknown UI module");
  await node.app.settings.cms.ui(ui);
  return { done: true };
}

export const cms = {
  node: {
    access: 1,
    js: ["pub/main.js"],
    render,
    api,
  },
};
