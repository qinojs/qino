import { clientIp, hee, Output, uid } from "@qino/qino";

import { reportIp } from "./guard.ts";

import type { App } from "@qino/qino";

// Unambiguous probe patterns in decoded path/query.
const EXPLOIT_RE = /\.\.[\\/]|\bunion\s+(?:all\s+)?select\b|<script\b|[?&]xdebug_session_start=|;(?:cat|wget|curl)(?:\s|\+|$)/i;

/** Experimental honeypots behind `security.betaHoneypots`:
 *  - decoy follow-up page on the robots.txt trap path so scrapers hit it twice and get blocked,
 *  - HTML comment and hidden (robots-disallowed) link pointing into the trap,
 *  - exploit pattern detection in decoded path and query. */
export function betaHoneypots(app: App, signal: AbortSignal, trap: string): void {
  const enabled = async () => Boolean(await app.settings.security.betaHoneypots);

  app.on("route", async ({ ctx }) => {
    if (!ctx.req.appPath.startsWith(trap) || !await enabled()) return;
    const base = ctx.req.appUrl + trap;
    const a = hee(`${base}${uid(6)}/`);
    const b = hee(`${base}${uid(6)}/`);
    const body = `<!doctype html><html><head><meta name="robots" content="noindex,nofollow"></head><body><a href="${a}">archive</a> <a href="${b}">index</a></body></html>`;
    throw new Output(body, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }, { signal });

  app.on("html-ready", async ({ ctx }) => {
    if (ctx.res.status >= 400 || !await enabled()) return;
    const url = ctx.req.appUrl + trap;
    ctx.res.html.head += `<!-- ${hee(url)}c/ -->\n`;
    ctx.res.html.inlineStyles.add(`a[href="${url}l/"]{display:none!important}`);
    ctx.res.html.content += `<a href="${hee(url)}l/" rel="nofollow" aria-hidden="true" tabindex="-1" hidden></a>\n`;
  }, { signal });

  app.on("request-start", ({ request, peerAddr, base }) => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith(base)) return;
    let target: string;
    try { target = decodeURIComponent(url.pathname.slice(base.length) + url.search); }
    catch { return; }
    if (!EXPLOIT_RE.test(target)) return;
    const ip = clientIp(request, peerAddr, app.trustedProxyHops);
    enabled().then((on) => on && reportIp(app, ip, 20, `suspicious pattern: ${target.slice(0, 100)}`)).catch(() => {});
  }, { signal });
}
