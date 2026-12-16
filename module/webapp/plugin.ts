import { App, Ctx, Output, Redirect, s, sha256b64url } from "@qino/qino";
import * as identity from "@qino/qino/identity";

import { APPLE_STATUS_BAR_STYLES, DISPLAY_MODES, manifest, ORIENTATIONS } from "./mod.ts";

import type { EventDecls } from "@qino/qino";

export const settingsSchema = {
  properties: {
    display: {
      type: "string",
      enum: DISPLAY_MODES,
      default: "browser",
      description: "Preferred browser chrome around the installed application.",
    },
    orientation: {
      type: "string",
      enum: ORIENTATIONS,
      default: "any",
      description: "Preferred screen orientation of the installed application.",
    },
    categories: {
      type: "string",
      "x-multiline": true,
      description: "Lower-case application categories, one per line.",
    },
    telephoneDetection: {
      type: "boolean",
      default: true,
      description: "Allow browsers and Skype integrations to detect telephone numbers.",
    },
    appleStatusBarStyle: {
      type: "string",
      enum: APPLE_STATUS_BAR_STYLES,
      description: "Apple standalone-mode status bar style.",
    },
  },
};

Object.assign(App.events, {
  "webapp:manifest": {
    description: "The web app manifest is built; change it.",
    data: s.object({ ctx: s.instance(Ctx).describe("The request."), manifest: s.record().describe("The manifest, as JSON.") }),
  },
} satisfies EventDecls);

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  let cached: Awaited<ReturnType<typeof buildHead>> | undefined;
  app.on("route", ({ ctx }) => route(ctx), { signal });
  app.on("html-ready", ({ ctx }) => {
    const key = ctx.req.url.host + ctx.req.appUrl;
    const ttl = ctx.dev ? 0 : ctx.userId ? 60_000 : 5 * 60_000;
    if (ttl && cached?.key === key && performance.now() - cached.at < ttl) return applyHead(ctx, cached);
    return buildHead(ctx, key).then((entry) => {
      if (!ctx.dev) cached = entry;
      applyHead(ctx, entry);
    });
  }, { signal });
}

function route(ctx: Ctx) {
  const appPath = ctx.req.appPath;
  if (appPath === "manifest.webmanifest") return serveManifest(ctx);
  if (appPath !== "favicon.ico" && appPath !== "apple-touch-icon.png") return;
  return (async () => {
    const icon = await (await identity.file(ctx.app, "icon"))?.exists();
    if (!icon) return;
    const size = appPath === "apple-touch-icon.png" ? 180 : 32;
    throw new Redirect(await icon.url({ w: size, h: size, fmt: "png", q: 90 }), 302, { "Cache-Control": "public, max-age=86400" });
  })();
}

async function serveManifest(ctx: Ctx) {
  const body = JSON.stringify(await manifest(ctx), null, 2) + "\n";
  const headers = {
    "Content-Type": "application/manifest+json; charset=utf-8",
    "Cache-Control": "no-cache",
    ETag: `W/"${await sha256b64url(body)}"`,
  };
  if (ctx.req.header("if-none-match") === headers.ETag) throw new Output(undefined, { status: 304, headers });
  throw new Output(body, { headers });
}

async function buildHead(ctx: Ctx, key: string) {
  const settings = ctx.app.settings.webapp;
  const [data, identityIcon, telephoneDetection] = await Promise.all([
    manifest(ctx),
    identity.file(ctx.app, "icon").then((f) => f?.exists()),
    settings.telephoneDetection,
  ]);
  const icon = Array.isArray(data.icons) ? data.icons[0] as Record<string, unknown> | undefined : undefined;
  const iconSrc = String(icon?.src ?? "");
  const links: [string, Record<string, string>][] = [[ctx.req.appUrl + "manifest.webmanifest", { rel: "manifest" }]];
  const metas: [string, string][] = [];

  if (iconSrc) links.push([iconSrc, { rel: "icon", ...(icon?.type ? { type: String(icon.type) } : {}) }]);
  if (data.theme_color) metas.push(["theme-color", String(data.theme_color)]);
  if (identityIcon) links.push([await identityIcon.url({ w: 180, h: 180, fmt: "png", q: 90 }), { rel: "apple-touch-icon" }]);
  if (data.display && data.display !== "browser") { // needed, checked 2026
    metas.push(["apple-mobile-web-app-capable", "yes"]);
    if (data.short_name) metas.push(["apple-mobile-web-app-title", String(data.short_name)]);
    const style = String(await settings.appleStatusBarStyle ?? "");
    if (style) metas.push(["apple-mobile-web-app-status-bar-style", style]);
  }
  if (!telephoneDetection) {
    metas.push(["format-detection", "telephone=no"], ["SKYPE_TOOLBAR", "SKYPE_TOOLBAR_PARSER_COMPATIBLE"]);
  }
  return { key, links, metas, at: performance.now() };
}

function applyHead(ctx: Ctx, entry: Awaited<ReturnType<typeof buildHead>>) {
  const html = ctx.res.html;
  for (const [url, attrs] of entry.links) html.link[url] = attrs;
  for (const [name, content] of entry.metas) html.meta[name] = content;
}
