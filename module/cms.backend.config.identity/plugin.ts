import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import api from "./nodeApi.ts";
import { render } from "./render.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, HtmlString } from "@qino/qino";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Identity", de: "Identität" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const id = app.settings.identity;
  const [name, org, contact] = await Promise.all([id.name, id.organization.name, id.contact.email]);
  return html`<div style="padding:1rem">
  <strong>${name || "—"}</strong>
  ${org ? html`<div>${org}</div>` : ""}
  ${contact ? html`<div>${contact}</div>` : ""}
</div>`;
}

export const cms = {
  node: {
    access: 1,
    js: ["pub/main.js"],
    render,
    api,
  },
};
