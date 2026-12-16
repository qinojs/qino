import { backend } from "@qino/qino/cms.backend";
import { dump } from "@nuxodin/dump";
import { $item, html, serveFile, sys } from "@qino/qino";

import type { HtmlString, App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const DUMP_JS = "https://cdn.jsdelivr.net/gh/nuxodin/dump.js@v1.5.2/mod.js";

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, "cms.backend.superuser.state", { en: "Server State", de: "Server-Status" });
}

function render(node: Node, opts: { ctx: Ctx }) {
  const t = node.app.t;
  return html.async`<div class=u2-card>
  <div class="-head u2-flex -Between">
    <span>${t`State`}</span>
    <button type=button data-reload><u2-ico icon=refresh>↻</u2-ico> ${t`Reload`}</button>
  </div>
  <div class=-body cms-part=state>${renderState(node, opts)}</div>
</div>`;
}

function renderState(node: Node, { ctx }: { ctx: Ctx }) {
  ctx.res.html.importMap.set(DUMP_JS, DUMP_JS); // ugly
  ctx.res.csp["script-src"][DUMP_JS] = true;
  const t = node.app.t;
  return html.async`<u2-tabs>
    <h3>Server / app</h3>
    <div>${dumpValue(node.app, 2)}</div>
    <h3>Context</h3>
    <div>${dumpValue(ctx, 2)}</div>
    <h3>Client / ctx</h3>
    <div data-client-ctx><em>${t`Loading…`}</em></div>
    <h3>${t`Static file cache`} (${serveFile.cache.size})</h3>
    <div>${renderFileCache(node.app)}</div>
  </u2-tabs>`;
}

function renderFileCache(app: App) {
  const t = app.t;
  if (!serveFile.cache.size) return html.async`<em>${t`No cached files yet.`}</em>`;
  const offset = Date.now() - performance.now();
  let total = 0;
  const rows = [...serveFile.cache].map(([path, v]) => {
    const size = v.bytes.byteLength;
    total += size;
    const atMs = Math.round(offset + v.at);
    const iso = new Date(atMs).toISOString();
    return html`<tr>
      <td><small><code>${path}</code></small>
      <td data-value=${size}><u2-bytes>${size}</u2-bytes>
      <td data-value=${atMs}><u2-time datetime="${iso}" type=relative>${iso}</u2-time>`;
  });
  return html.async`<p><b>${rows.length}</b> ${t`Cached files`} · <b><u2-bytes>${total}</u2-bytes></b></p>
  <u2-table style="padding:0">
    <table class="u2-table -Sticky -NoSideGaps">
      <thead><tr>
        <th data-sort-handler>${t`Path`}
        <th data-sort-handler>${t`Size`}
        <th data-sort-handler>${t`Last used`}
      <tbody>${html.join(rows)}</tbody>
    </table>
  </u2-table>`;
}

function dumpValue(value: unknown, depth: number) {
  try {
    return html.raw(dump(value, {
      depth,
      inherited: true,
      symbols: true,
      callGetters: true,
      order: false,
      customRender: safeRender,
    }));
  } catch (err) {
    return html`<pre>${err instanceof Error ? err.stack ?? err.message : String(err)}</pre>`;
  }
}

function safeRender(value: unknown) {
  if (typeof value !== "function") return;
  if ((value as unknown as Record<symbol, unknown>)[$item]) return `<em>[item.js proxy]</em>`; // don't read .name/.length → no autoviv
  return String(html`<function>function <b>${value.name}</b>(${value.length})</function>`);
}

export function backendDashboardWidget(app: App): Promise<HtmlString> {
  const rss = sys.memoryUsage().rss;
  const upSec = Math.floor(performance.now() / 1000);
  const h = Math.floor(upSec / 3600), m = Math.floor((upSec % 3600) / 60);
  return html.async`<div class=-body>
    <b><u2-bytes>${rss}</u2-bytes></b> ${app.t`memory`}<br>
    <small>${app.t`uptime`} ${h}h ${m}m</small>
  </div>`;
}

export const cms = {
  node: {
    access: 1,
    js: ["pub/main.js"],
    render,
    parts: {
      state: renderState,
    },
  },
};
