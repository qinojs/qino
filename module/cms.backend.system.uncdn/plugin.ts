import { setTimeout } from "node:timers";
import * as nodePath from "node:path";
import { fs, html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { cacheByteLimit, uncdn } from "@qino/qino/uncdn";

import manifest from "./manifest.json" with { type: "json" };

import type { App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }) {
  await backend.takeOver(app, "cms.backend.superuser.uncdn", name);
  await backend.install(app, name, { en: "UnCDN Cache", de: "UnCDN Cache" });
}

const snapshots = new WeakMap<App, ReturnType<typeof scan>>();

async function scan(root: string) {
  const folders = new Map<string, { name: string; isDirectory: boolean; size: number }[]>();
  async function visit(path: string): Promise<number> {
    const entries = await fs.list(root + path).catch(() => []);
    const items = await Promise.all(entries.filter(e => e.isDirectory || e.isFile).map(async e => {
      const file = path + e.name;
      const size = e.isDirectory ? await visit(file + "/") : await fs.size(root + file, { ttl: 0 }) ?? 0;
      return { name: e.name, isDirectory: e.isDirectory, size };
    }));
    folders.set(path, items);
    return items.reduce((sum, item) => sum + item.size, 0);
  }
  return { folders, totalSize: await visit("") };
}

function snapshot(app: App) {
  return snapshots.getOrInsertComputed(app, () => {
    const pending = scan(app.modules.get("uncdn")!.cache);
    const expire = () => {
      if (snapshots.get(app) === pending) snapshots.delete(app);
    };
    pending.then(() => setTimeout(expire, 30_000).unref(), expire);
    return pending;
  });
}

/** The cache as a u2-tree, and the bytes below `path`. */
async function buildTree(app: App, path: string) {
  const [{ folders, totalSize }, tDelete] = await Promise.all([snapshot(app), app.t`Delete`]);
  const entries = folders.get(path) ?? [];
  entries.sort((a, b) =>
    a.isDirectory === b.isDirectory ? a.name.localeCompare(b.name) : a.isDirectory ? -1 : 1
  );
  const tree = html.join(entries.map(({ name, isDirectory, size }) => {
    const file = path + name;
    const lazy = isDirectory && folders.get(file + "/")?.length;
    return html`<u2-tree ${lazy ? html`aria-expanded="false" data-path="${file}/"` : ""}>
      <u2-ico slot=icon icon=${isDirectory ? "folder" : "description"}>${isDirectory ? "🗀" : "🗎"}</u2-ico>
      ${isDirectory ? name : html`<code>${name}</code>`}
      <small style="margin-left:auto"><u2-bytes>${size}</u2-bytes></small>
      <button data-delete="${file}" class=u2-unstyle aria-label="${tDelete}" u2-confirm><u2-ico icon=delete>✕</u2-ico></button>
    </u2-tree>`;
  }));
  return { tree, totalSize };
}

async function nodeApi(node: Node, { path }: { path: string }) {
  const { tree } = await buildTree(node.app, path);
  return { html: tree.html };
}

async function render(node: Node, { vars = {} }: { vars?: Record<string, unknown> } = {}) {
  const { app } = node;
  const t = app.t;
  const cacheDir = app.modules.get("uncdn")!.cache;
  const root = nodePath.resolve(cacheDir);

  // Empty path = whole cache; other paths must stay inside it. uncdn recreates the directory itself.
  if (vars.delete !== undefined) {
    const target = nodePath.resolve(root, String(vars.delete).replace(/^\/+/, ""));
    if (target === root || target.startsWith(root + nodePath.sep))
      await fs.remove(target, { recursive: true }).catch(() => {}); // already gone
    snapshots.delete(app);
  }

  const { tree, totalSize } = await buildTree(app, "");
  const maxCacheBytes = cacheByteLimit(await app.settings.uncdn.maxCacheBytes);
  const origins = [...uncdn(app).origins].sort();

  return html.async`<div class=u2-flex>
  <div class="u2-card -sidebar" style="flex:0 0 auto">
    <div class=-head>${t`Info`}</div>
    <div>
      <table class=u2-table>
        <tr>
          <td>${t`Cache size`}
          <td><u2-bytes>${totalSize}</u2-bytes>
        <tr>
          <td>${t`Max cache bytes`}
          <td><u2-bytes>${maxCacheBytes}</u2-bytes>
        <tr>
          <td>${t`Cache path`}
          <td><small><code>${cacheDir}</code></small>
      </table>
    </div>
    <div class=-head>${t`Allow-list (CSP)`}</div>
    <div>
      ${origins.length ? html`<table class=u2-table>${origins.map(o => html`<tr><td><small><code>${o}</code></small>`)}</table>` : html.async`<em>${t`No origins declared yet.`}</em>`}
    </div>
    <div class=-head>${t`Actions`}</div>
    <div>
      <button data-delete="" u2-confirm><u2-ico icon=delete>✕</u2-ico> ${t`Delete all`}</button>
    </div>
  </div>
  <div class=u2-card style="flex:0 1 30rem">
    <div class=-head>${t`Cached files`}</div>
    <div>
      ${tree.html ? html.async`<u2-tree aria-label="${t`Cached files`}">${tree}</u2-tree>` : html.async`<em>${t`No cached files yet.`}</em>`}
    </div>
  </div>
</div>`;
}

export const cms = {
  node: {
    access: 1,
    js: ["pub/main.js"],
    api: nodeApi,
    render,
  },
};
