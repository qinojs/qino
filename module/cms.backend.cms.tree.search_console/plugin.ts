import { ApiError } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { gscInspectUrl, syncSearchConsole } from "@qino/qino/seo";

import { listRows, renderView } from "./render.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Search Console", de: "Search Console" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function api(node: Node, vars: Record<string, unknown>): Promise<unknown> {
  if (vars.sync) {
    try { return await syncSearchConsole(node.app); }
    catch (e) { throw new ApiError(422, (e as Error).message); }
  }
  if (typeof vars.inspect === "string" && vars.inspect) {
    try { return await gscInspectUrl(node.app, vars.inspect); }
    catch (e) { throw new ApiError(422, (e as Error).message); }
  }
  return false;
}

type Args = { ctx: Ctx; vars?: Record<string, unknown> };
const render = (node: Node, args: Args) => node.app.t.with(name, () => renderView(node, args));
const list = (node: Node, args: Args) => node.app.t.with(name, () => listRows(node, args));

export const cms = {
  node: {
    access: 1,
    js: ["pub/main.js"],
    css: ["pub/main.css"],
    render,
    parts: { list },
    api,
  },
};
