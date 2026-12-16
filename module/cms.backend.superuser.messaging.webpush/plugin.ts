import { html, unixTime } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import * as u2 from "@qino/qino/u2";
import { subscriptions as subscriptionList } from "@qino/qino/messaging.webpush";

import { channels, render, send, subscriptions } from "./render.ts";
import api from "./nodeApi.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, HtmlString } from "@qino/qino";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Web Push", de: "Web Push" });
}

const RECENT = 7;

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const t = app.t;
  const week = unixTime() - RECENT * 86400;
  const [totals, recent, labels] = await Promise.all([
    app.db.row`SELECT COUNT(*) AS n,
        SUM(CASE WHEN usr_id IS NULL THEN 1 ELSE 0 END) AS anon,
        SUM(CASE WHEN created > ${week} THEN 1 ELSE 0 END) AS fresh,
        SUM(CASE WHEN error IS NULL THEN 0 ELSE 1 END) AS failing,
        (SELECT COUNT(*) FROM webpush_channel) AS channels
      FROM webpush_subscription`.catch(() => undefined),
    subscriptionList(app, RECENT),
    Promise.all([t`subscriptions`, t`anonymous`, t`channels`, t`new in ${RECENT} days`, t`failing`]),
  ]);
  const [subsLabel, anonLabel, channelsLabel, freshLabel, failingLabel] = labels;
  const fresh = Number(totals?.fresh ?? 0);
  const failing = Number(totals?.failing ?? 0);

  return html`<div class=-body>
    <b>${Number(totals?.n ?? 0)}</b> ${subsLabel}
    ${Number(totals?.anon ?? 0) ? html`<small>(${totals!.anon} ${anonLabel})</small>` : ""}<br>
    <b>${Number(totals?.channels ?? 0)}</b> ${channelsLabel}
    ${fresh ? html` · <span class=u2-badge>+${fresh} ${freshLabel}</span>` : ""}
    ${failing ? html` · <span class=u2-badge>${failing} ${failingLabel}</span>` : ""}
    ${recent.length ? html`<table class=u2-table>${recent.map((s) => html`<tr>
      <td>${s.username ?? (s.usr_id ? "#" + s.usr_id : anonLabel)}
      <td>${(s.channels as string[]).join(", ")}
      <td>${u2.el.time(s.created)}`)}</table>` : ""}
  </div>`;
}

export const cms = {
  node: {
    access: 1,
    js: ["pub/main.js"],
    render,
    api,
    parts: { channels, send, subscriptions },
  },
};
