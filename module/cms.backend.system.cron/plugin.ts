import { html } from "@qino/qino";
import { status } from "@qino/qino/cron";
import { backend } from "@qino/qino/cms.backend";

import { counts, list, render, summary } from "./render.ts";
import api from "./nodeApi.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, HtmlString } from "@qino/qino";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.takeOver(app, "cms.backend.superuser.cron", name);
  await backend.install(app, name, { en: "Cron jobs", de: "Cron-Jobs" });
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const { active, running, failed } = counts(await status(app));
  return html.async`<div class=-body>
    <b>${active}</b> ${app.t`jobs`}
    ${running ? html.async` · <span class=u2-badge>${running} ${app.t`running`}</span>` : ""}
    ${failed ? html.async` · <span class=u2-badge style="--color:var(--red)">${failed} ${app.t`failed`}</span>` : ""}
  </div>`;
}

export const cms = {
  node: {
    access: 1,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
    render,
    api,
    parts: { list, summary },
  },
};
