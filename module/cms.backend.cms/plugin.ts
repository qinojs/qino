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
  const t = app.t;
  const active = String(await app.settings.cms.ui ?? "");
  const color = String(await app.settings.cms.uiColor ?? "");
  return html.async`<div class=u2-flex>
  <div class=u2-card>
    <div class=-head>${t`User interface`}</div>
    <div class=-body>
      ${choices.length ? html.async`<select name=ui aria-label="${t`User interface`}">
        <option value="">${t`Default`}
        ${choices.map((n) => html`<option value="${n}" ${n === active ? "selected" : ""}>${n.slice("cms.ui.".length)}`)}
      </select>` : ""}
      <input type=color name=uiColor value="${color}" aria-label="${t`Color`}">
      ${color ? html.async`<button type=button name=resetColor>${t`Reset`}</button>` : ""}
    </div>
  </div>
  ${renderDashboard(node)}
</div>`;
}

async function api(node: Node, vars: Record<string, unknown>): Promise<unknown> {
  const { settings } = node.app;
  if ("ui" in vars) {
    const ui = String(vars.ui ?? "");
    if (ui && !uis(node.app).includes(ui)) throw new Error("Unknown UI module");
    await settings.cms.ui(ui);
  } else if ("uiColor" in vars) {
    const color = String(vars.uiColor ?? "");
    if (color && !/^#[\da-f]{6}$/i.test(color)) throw new Error("Not a color: #rrggbb");
    await settings.cms.uiColor(color);
  } else return false;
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
