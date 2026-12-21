import { hee, Output, uid } from "@qino/qino";

import type { App } from "@qino/qino";

// Unambiguous probe patterns in decoded path and query. Traversal only in the path: browsers resolve
// "../" there themselves, in a query it can be a harmless relative path.
const TRAVERSAL_RE = /\.\.[\\/]/;
const EXPLOIT_RE = /\$\{jndi:|\bunion\s+(?:all\s+)?select\b|<script\b|\/etc\/passwd|php:\/\/|\0|[?&]xdebug_session_start=|;(?:cat|wget|curl)\b/i;

// Where a request into the trap came from, by its first segment.
const REASONS: Record<string, string> = { "c/": "html comment", "l/": "hidden link", "d/": "decoy link" };

/** Experimental honeypots behind `security.betaHoneypots`, apart from `robotsHoneypot`:
 *  - an own trap path, disallowed in robots.txt (new on every start),
 *  - a decoy follow-up page on it so scrapers hit it twice and get blocked,
 *  - HTML comment and hidden link pointing into the trap,
 *  - exploit pattern detection in decoded path and query. */
export function betaHoneypots(app: App, signal: AbortSignal): void {
  const enabled = async () => Boolean(await app.settings.security.betaHoneypots);
  const trap = uid(8) + "/";

  app.on("seo:robots", async ({ ctx, lines }) => {
    if (await enabled()) lines.push(`Disallow: ${ctx.req.appUrl}${trap}`);
  }, { signal });

  // On route, not request-start: the user is known then, and superusers do not lock themselves out.
  app.on("route", async ({ ctx }) => {
    const { appPath, url } = ctx.req;
    let query: string;
    // "+" in a query means a space, as forms encode it
    try { query = decodeURIComponent(url.search.replaceAll("+", " ")); }
    catch { return; }
    if (!TRAVERSAL_RE.test(appPath) && !EXPLOIT_RE.test(appPath + query)) return;
    if (!await enabled()) return;
    app.fire("suspicious", { ctx, weight: 20, reason: `suspicious pattern: ${(appPath + query).slice(0, 100)}` }).catch(() => {});
  }, { signal });

  app.on("route", async ({ ctx }) => {
    const path = ctx.req.appPath;
    if (!path.startsWith(trap) || !await enabled()) return;
    const sub = path.slice(trap.length);
    const reason = REASONS[sub.slice(0, 2)] ?? "trap";
    app.fire("suspicious", { ctx, weight: 30, reason: `honeypot: ${reason}` }).catch(() => {});
    // One deterministic follow-up link (and none on d/ itself), so distributed crawlers don't multiply URLs.
    const next = sub.startsWith("d/") ? "" : `<a href="${hee(`${ctx.req.appUrl}${trap}d/`)}">archive</a>`;
    const body = `<!doctype html><html><head><meta name="robots" content="noindex,nofollow"></head><body>${next}</body></html>`;
    throw new Output(body, { status: 200, headers: { "Content-Type": "text/html; charset=utf-8" } });
  }, { signal });

  app.on("html-ready", async ({ ctx }) => {
    if (ctx.res.status >= 400 || !await enabled()) return;
    const url = ctx.req.appUrl + trap;
    ctx.res.html.head += `<!-- ${hee(url)}c/ -->\n`;
    ctx.res.html.inlineStyles.add(`a[href="${url}l/"]{display:none!important}`);
    ctx.res.html.content += `<a href="${hee(url)}l/" rel="nofollow" aria-hidden="true" tabindex="-1" hidden></a>\n`;
  }, { signal });
}
