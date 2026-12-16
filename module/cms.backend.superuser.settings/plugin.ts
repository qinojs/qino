import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import manifest from "./manifest.json" with { type: "json" };

import type { Ctx, App } from "@qino/qino";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.takeOver(app, "cms.backend.settings", name);
  await backend.install(app, name, { en: "Settings", de: "Einstellungen" });
}

function render(_node: unknown, { ctx }: { ctx: Ctx }) {
  ctx.res.html.scripts.add(ctx.req.moduleUrl + "core/pub/js/SettingsEditor.mjs");
  return html`<div class=u2-card style="flex:0 1 40rem">
  <div class=-head>Settings</div>
  <div>
    <settings-editor source="/api/core/settings"></settings-editor>
  </div>
</div>`;
}

export const cms = {
  node: {
    access: 1,
    render,
  },
};
