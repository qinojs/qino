import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { geoip, NAMES } from "@qino/qino/locale.geoip";

import api from "./nodeApi.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, HtmlString, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "IP to country", de: "IP zu Land" });
}
export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

const LABELS: Record<string, string> = { dbip: "DB-IP Lite", rir: "Regional Internet Registries", server: "Server" };

const showTime = (ms?: number) => ms ? new Date(ms).toISOString().slice(0, 16).replace("T", " ") : "";

/** "Schweiz (CH)", or the code alone where the language has no name for it. */
const countryName = (id: string | undefined, lang: string) =>
  id ? `${new Intl.DisplayNames([lang], { type: "region" }).of(id) ?? id} (${id})` : undefined;

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const { app } = node;
  const t = app.t;
  const source = String(await app.settings["locale.geoip"].source ?? "dbip");
  const options = NAMES.map((v) => html`<option value=${v} ${v === source ? "selected" : ""}>${LABELS[v] ?? v}`);
  const fetched = await geoip.fetched(app);
  const ip = ctx.req.clientIp;
  const own = countryName(await geoip.country(app, ip), ctx.lang);
  const size = await geoip.size(app);
  const ownTable = source !== "server"; // a table of its own
  const count = (n: number) => `${Math.round(n / 1000)}k`;

  return html.async`<div class=u2-card>
  <div class=-head>
    ${t`IP to country`}
  </div>
  <div>
    <label>
      ${t`Source`}
      <select class=-source>${options}</select>
    </label>
    ${ownTable ? "" : html.async`<form class=-server>
      <input name=server type=url value="${app.settings["locale.geoip"].server}" placeholder="https://ops.example.com/" aria-label="${t`Address`}" required>
      <button>${t`Save`}</button>
    </form>`}
  </div>
  <table class=u2-table>
    <thead>
      <tr>
        <th>
        <th> DB-IP Lite
        <th> ${t`Registries`}
        <th> ${t`Server`}
    <tbody>
      <tr>
        <th> ${t`Accuracy`}
        <td> ${t`where addresses are used`}
        <td> ${t`where blocks were handed out; less exact for blocks used in several countries`}
        <td> ${t`as the source of the server`}
      <tr>
        <th> ${t`Memory`}
        <td> ~6 MB
        <td> ~3 MB
        <td> ${t`below`} 1 MB
      <tr>
        <th> ${t`Download`}
        <td> ~5 MB, ${t`published monthly`}
        <td> ~45 MB, ${t`published daily`}
        <td> ${t`none`}
      <tr>
        <th> ${t`Licence`}
        <td> CC BY 4.0: ${t`pages using the result should credit`} <a href="https://db-ip.com" target=_blank>db-ip.com</a>
        <td> ${t`public, no credit needed`}
        <td> ${t`as the source of the server`}
  </table>
  <div>
    ${ownTable ? html.async`<p>
      <small>${t`Held in memory, so a lookup takes microseconds and never touches the disk. Building the table (at start and after an update) takes up to ~80 MB more for about half a minute.`}</small>
    </p>
    <p>
      <button class=-now>${t`Update now`}</button>
      <small>${fetched ? html.async`${t`last`} ${showTime(fetched)}` : t`never fetched`} · ${t`fetched anew automatically every four weeks`}</small>
    </p>
    <p>
      ${size ? html.async`${t`Loaded`}: ${count(size.v4)} IPv4, ${count(size.v6)} IPv6 ${t`ranges`}` : t`Loading…`}
    </p>` : html.async`<p>
      <small>${t`Another app with the module locale.geoip.server answers. Its answers are remembered, and only shortened addresses are sent.`}</small>
    </p>`}
    <p>
      ${t`Your address`}: ${ip} → ${own ?? t`unknown`}
    </p>
    <form class=-test>
      <input name=ip placeholder="${t`Test an address`}" required>
      <button>${t`Look up`}</button>
      <output></output>
    </form>
  </div>
</div>`;
}

export async function backendDashboardWidget(app: App): Promise<HtmlString> {
  const source = String(await app.settings["locale.geoip"].source ?? "dbip");
  const fetched = await geoip.fetched(app);
  return html.async`<div>
  ${LABELS[source] ?? source}<br>
  <small>${fetched ? showTime(fetched) : source === "server" ? app.settings["locale.geoip"].server : app.t`never fetched`}</small>
</div>`;
}

export const cms = { node: { access: 1, render, api, js: ["pub/main.js"] } };
