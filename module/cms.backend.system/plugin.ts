import { html, sys } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import * as u2 from "@qino/qino/u2";

import denoJson from "../../deno.json" with { type: "json" };
import { findCheck, getHealthChecks } from "./lib/healthRegistry.ts";
import { cap, solutionsHtml } from "./lib/solutions.ts";
import { markInstance } from "./lib/instanceMarker.ts";
import { database, dbSizes, dbVariables } from "./parts/database.ts";
import storage from "./parts/storage.ts";
import api from "./nodeApi.ts";

import type { App, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export { healthChecks } from "./healthChecks.ts";

export function init(app: App, { signal }: { signal: AbortSignal }): Promise<void> {
  return markInstance(app.dir, signal);
}

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, "cms.backend.system", { en: "System", de: "System" });
}

/** Severities that mean something is wrong; the others are maintenance and stay on the health page. */
const PROBLEMS = ["error", "warning", "notice"];

// Whatever takes time is an empty `cms-part` here, which the client loads after the page.
function render(node: Node) {
  const { t } = node.app;
  return html.async`
<div class=u2-flex>
  ${health(node)}
  ${qino(node.app)}
  ${server(node.app)}
  ${database(node)}
  <div class=u2-card>
    <div class=-head>${t`Disk space`}</div>
    <div cms-part=storage aria-busy=true style="padding:0">…</div>
  </div>
</div>`;
}

// Placeholders only — the client runs the checks one by one through the `health-item` part.
async function health(node: Node) {
  const { app } = node;
  const { t } = app;
  const items = (await getHealthChecks(app)).filter(({ type }) => PROBLEMS.includes(type)).map(({ type, mod, name }) =>
    html`<div class=healthy_item data-type="${type}" data-mod="${mod}" data-name="${name}">
  <small>${mod}</small><br>
  <strong>${cap(name)}</strong>
</div>`
  );
  return html.async`
<div class=u2-card>
  <div class=-head>${t`Health`}</div>
  <div class=-body style="max-height:43.75rem">
    <div class=healthy_container>
      ${items}
      <span class=-allok hidden style="color:green">&#10003; ${t`All OK`}</span>
      ${healthLink(node)}
    </div>
  </div>
</div>`;
}

async function healthLink(node: Node) {
  const url = (await backend.toModuleUrl(node, "cms.backend.system.health"))();
  return url ? html.async`<a href="${url}">${node.app.t`All checks`}</a>` : "";
}

/** The version in a pinned CDN url: ".../u2@2.0.0/" → "2.0.0". */
const pinned = (url: string) => url.match(/@v?([^/@]+)\/$/)?.[1];

async function qino(app: App) {
  const { t, modules, languages } = app;
  const address = await app.settings.core.url;
  const failed = modules.failures().size;
  return html.async`
<div class=u2-card>
  <div class=-head>Qino</div>
  <div style="padding:0">
    <table class=u2-table>
      <tr><td>${t`Version`}:<td>${denoJson.version}
      <tr><td>u2:<td>${pinned(denoJson.imports["@qino/u2/"])}
      <tr><td>item.js:<td>${pinned(denoJson.imports["@qino/item-cdn/"])}
      <tr><td>${t`Modules`}:<td>${modules.linked().length}${failed ? html.async` <span class=u2-badge style="--color:var(--red)">${failed} ${t`failed`}</span>` : ""}
      <tr><td>${t`Languages`}:<td>${languages.all.join(", ")}
      <tr><td>${t`Public address`}:<td>${address ? backend.link(address) : "–"}
      <tr><td>${t`Development mode`}:<td>${app.dev ? t`on` : t`off`}
      <tr><td>${t`Directory`}:<td>${app.dir}
    </table>
  </div>
</div>`;
}

function server(app: App) {
  const { t } = app;
  const osStart = new Date(Date.now() - sys.osUptime() * 1000).toISOString(); // requires --allow-sys
  return html.async`
<div class=u2-card>
  <div class=-head>${t`Server`}</div>
  <div style="padding:0">
    <table class=u2-table>
      ${processRows(app)}
      <tr><td>${t`Server Uptime`}:<td>${u2.el.time(osStart, { second: true })}
      <tr><td>${t`PID`}:<td>${sys.pid}
    </table>
  </div>
</div>`;
}

function processRows({ t }: App) {
  const mem = sys.memoryUsage();
  const load = sys.loadavg();
  const appStart = new Date(Date.now() - performance.now()).toISOString();
  return html.async`
  <tr><td>${t`Runtime`}:<td>${sys.runtime}
  <tr><td>${t`App Uptime`}:<td>${u2.el.time(appStart, { second: true })}
  <tr><td>${t`Load (1m/5m/15m)`}:<td>${load.map((n) => n.toFixed(2)).join(" / ")}
  <tr><td>${t`RAM (RSS)`}:<td><u2-bytes>${mem.rss}</u2-bytes>
  <tr><td>${t`Heap`}:<td><u2-bytes>${mem.heapUsed}</u2-bytes> / <u2-bytes>${mem.heapTotal}</u2-bytes>`;
}

// Only what is known at once: the dashboard waits for its widgets.
export async function backendDashboardWidget(app: App, page: Node): Promise<HtmlString> {
  const link = await healthLink(page);
  return html.async`<div style="overflow:auto; padding:0">
<table class=u2-table style="white-space:nowrap">
  <tr><td>Qino:<td>${denoJson.version}
  ${processRows(app)}
</table>
</div>
${link ? html.async`<div class=-body>${app.t`Health`}: ${link}</div>` : ""}`;
}

// One health box, run on demand: nothing when the check passes.
async function healthItem(node: Node, { vars }: { vars: Record<string, unknown> }) {
  const check = findCheck(await getHealthChecks(node.app), vars);
  if (!check) return html.raw("");

  const data = await Promise.try(check.run).catch(() => null);
  if (!data) return html.raw("");

  return html`<small>${check.mod}</small><br>
  <strong>${cap(check.name)}</strong>
  ${data.info ? html`<p>${html.raw(data.info)}</p>` : ""}
  <div style="display:flex;flex-wrap:wrap;justify-content:flex-end;margin-top:.5rem">${solutionsHtml(data)}</div>`;
}

export const cms = {
  node: {
    access: 1,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
    render,
    api,
    parts: {
      storage,
      "db-sizes": dbSizes,
      "db-variables": dbVariables,
      "health-item": healthItem,
    },
  },
};
