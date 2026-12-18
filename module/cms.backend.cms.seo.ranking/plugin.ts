import { ApiError, errMsg, isEmptyObject } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { bingInspectUrl, gscInspectUrl, rankingSources, syncBingWebmaster, syncSearchConsole } from "@qino/qino/seo";

import { listRows, renderView } from "./render.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Ranking", de: "Ranking" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

async function api(node: Node, vars: Record<string, unknown>): Promise<unknown> {
  const app = node.app;

  if (vars.sync) {
    const target = typeof vars.sync === "string" ? vars.sync : "all";
    const sources = await rankingSources(app);
    const results: Record<string, unknown> = {};
    const errors: string[] = [];
    await Promise.all(sources.filter((s) => target === "all" || target === s.id).map(async (s) => {
      try {
        if (s.id === "google") results.google = await syncSearchConsole(app);
        else if (s.id === "bing") results.bing = await syncBingWebmaster(app);
      } catch (e) {
        errors.push(`${s.label}: ${errMsg(e)}`);
      }
    }));
    if (errors.length && isEmptyObject(results)) throw new ApiError(422, errors.join("\n"));
    return { done: true, results, errors };
  }

  if (typeof vars.inspect === "string" && vars.inspect) {
    const source = typeof vars.source === "string" ? vars.source : "all";
    try {
      if (source === "bing") return await bingInspectUrl(app, vars.inspect);
      return await gscInspectUrl(app, vars.inspect);
    } catch (e) {
      if (source === "all") {
        try { return await bingInspectUrl(app, vars.inspect); } catch { /* fall through */ }
      }
      throw new ApiError(422, errMsg(e));
    }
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
