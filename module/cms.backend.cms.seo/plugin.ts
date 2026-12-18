import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { readSeoMap } from "@qino/qino/seo";

import api from "./nodeApi.ts";
import { render, renderFiles, renderMetaList, renderRobotsPreview, renderServiceList } from "./render.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, HtmlString } from "@qino/qino";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "SEO", de: "SEO" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const [meta, files, services, indexnow] = await Promise.all([
    readSeoMap(app, "meta"),
    readSeoMap(app, "files"),
    readSeoMap(app, "services"),
    app.settings.seo.indexnow,
  ]);
  const verified = Object.keys(meta).length + Object.keys(files).length;
  const activeServices = Object.keys(services).length;
  return app.t.with(name, () => html.async`<div class=-body>
  <div><b>${verified}</b> ${app.t`verifications & files`}</div>
  <div><b>${activeServices}</b> ${app.t`active services`}</div>
  ${indexnow ? html.async`<div>IndexNow: ${app.t`active`}</div>` : ""}
</div>`);
}

export const cms = {
  node: {
    access: 1,
    js: ["pub/main.js"],
    css: ["pub/main.css"],
    render,
    parts: {
      metaList: renderMetaList,
      serviceList: renderServiceList,
      files: renderFiles,
      robotsPreview: renderRobotsPreview,
    },
    api,
  },
};
