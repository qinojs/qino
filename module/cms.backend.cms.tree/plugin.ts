import { html, unixTime } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";

import { breadcrumb } from "./mod.ts";

import { list } from "./parts/list.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { HtmlString, Ctx, App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Pages", de: "Seiten" });
}

function render(node: Node, { ctx }: { ctx: Ctx }) {
  const { t } = node.app;
  return html.async`<div class=u2-card style="flex:0 1 75rem">
  <div class=-head>${t`Structure`}</div>
  <div>
    <label><input type=checkbox data-toggle-contents${ctx.settings.cms.admin.showContents() ? " checked" : ""}> ${t`Show contents`}</label>
    <div>${breadcrumb(node, ctx)}</div>
  </div>
  <table class="u2-table cmsBeTree">
    <thead>
      <tr>
        <th style="width:1.25rem"> ${t`No.`}
        <th style="min-width:15.625rem"> ${t`Page`}
        <th style="width:5rem"> ${t`Online from`}
        <th style="width:5rem"> ${t`Online until`}
        <th style="width:5rem"> ${t`Public`}
        <th style="width:5rem"> ${t`Visible`}
        <th style="width:5rem"> ${t`Searchable`}
        <th style="width:10rem"> ${t`Layout`}
    <tbody cms-part=list>
      ${list(node, { ctx, vars: {} })}
  </table>
</div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const { db, t } = app, now = unixTime();
  const r = await db.row`SELECT COUNT(*) AS total,
    SUM(CASE WHEN (online_start != 0 AND online_start > ${now}) OR (online_end != 0 AND online_end < ${now}) THEN 1 ELSE 0 END) AS offline,
    SUM(CASE WHEN visible = ${false} THEN 1 ELSE 0 END) AS hidden
    FROM page WHERE type = 'p'`;
  return html.async`<div style="overflow:auto; padding:0">
<table class=u2-table style="white-space:nowrap">
  <tr><td>${t`Pages total`}:<td>${Number(r?.total ?? 0)}
  <tr><td>${t`Offline`}:<td>${Number(r?.offline ?? 0)}
  <tr><td>${t`Hidden`}:<td>${Number(r?.hidden ?? 0)}
</table>
</div>`;
}

export const cms = {
  node: {
    css: ["pub/main.css"],
    js: ["pub/main.js"],
    render,
    parts: {
      list,
    },
  },
};
