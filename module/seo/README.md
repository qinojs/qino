# seo

Serves `robots.txt`, `sitemap.xml`, optional `llms.txt`, IndexNow key files and static verification/standard files below the app URL. Also injects site-wide `<meta>` / `<link>` tags, structured data (`jsonLd`), title affixes and configured analytics/webmaster services with matching CSP directives.

## Events

Modules extend generated files via `seo:robots`, `seo:sitemap` and `seo:llms`:

```ts
app.on("seo:robots", ({ ctx, lines }) => {
  lines.push(`Disallow: ${ctx.req.appUrl}intern/`);
}, { signal });

app.on("seo:sitemap", ({ base, urls }) => {
  urls.push(base + "shop/");
  urls.push({ url: { en: base + "en/about", de: base + "de/ueber-uns" }, lastmod: 1726560000, image: base + "img/about.jpg" });
}, { signal });

app.on("seo:llms", ({ lines }) => {
  lines.push("## Docs\n- [API](https://example.com/docs)");
}, { signal });
```

## Structured data

```ts
import { jsonLd } from "@qino/qino/seo";

jsonLd(ctx, { "@type": "BlogPosting", headline: title, mainEntityOfPage: { "@id": canonical } });
```

## Verification, standard files & services

Configured via `app.settings.seo` (or the `cms.backend.cms.seo` UI):
- `meta`: site-wide `<meta name="…" content="…">` tags (Google Search Console, Bing, Yandex, Ahrefs, Meta, Pinterest, AdSense, …)
- `files`: static files served below the app root (`google….html`, `BingSiteAuth.xml`, `.well-known/security.txt`, `.well-known/atproto-did`, `ads.txt`, …)
- `links`: multiline `rel href` entries (`me https://mastodon.social/@you`, `hub https://…`)
- `robots`: extra lines appended to `robots.txt` (e.g. AI crawler rules)
- `llms`: content served at `/llms.txt`
- `indexnow`: key served at `/<key>.txt`; push changes with `notifyIndexNow(app, urls)`
- `services`: built-in analytics, heatmap & marketing tags (GA4, GTM, Matomo, Plausible, Umami, Fathom, Simple Analytics, Pirsch, PostHog, Cloudflare, Clarity, Hotjar, Meta Pixel, Google Ads, LinkedIn, TikTok, Pinterest, Microsoft UET) — extensible via `registerService(app, def)`.
