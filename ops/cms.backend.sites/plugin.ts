import { header, Output, requireStepUp } from "@qino/qino";
import { cms as cmsOf } from "@qino/qino/cms";
import { backend } from "@qino/qino/cms.backend";
import { pack } from "@qino/qino/sites";

import api from "./nodeApi.ts";
import { list, render } from "./render.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { App } from "@qino/qino";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Sites", de: "Websites" });
}

/** `?sites_pack=<name>` streams a packed site to whoever may use the page. */
export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.on("route", async ({ ctx }) => {
    const site = ctx.req.query.sites_pack;
    if (!site) return;
    const node = await cmsOf(app).nodeByModule(name);
    if (!node || await node.access(ctx.user) < 1) throw new Output("Not Found", { status: 404 });
    await requireStepUp(ctx).catch(() => { throw new Output("Forbidden", { status: 403 }); }); // the button asks for it first
    throw new Output(await pack(app, site), {
      headers: [header.contentDisposition("attachment", `${site}.tar.gz`), ["Content-Type", "application/gzip"]],
    });
  }, { signal });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

export const cms = {
  node: {
    access: 1,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
    render,
    api,
    parts: { list },
  },
};
