import { hee } from "@qino/qino";

import { htmlAttr } from "./verify.ts";

import type { App, Ctx } from "@qino/qino";
import type { DetectedSnippet } from "./verify.ts";

type ServiceGroup = "analytics" | "heatmaps" | "marketing";

export type ServiceDef = {
  id: string;
  label: string;
  group: ServiceGroup;
  placeholder: string;
  hint?: string;
  url?: string;
  /** Optional extractor so users can paste full provider <script> snippets directly. */
  extract?: (raw: string) => string;
  /** Distinctive pattern required before universal Quick-Paste tries `extract`. */
  detect?: RegExp;
  validate: (value: string) => boolean;
  apply: (ctx: Ctx, value: string) => void;
};

const SAFE_ID = /^[a-zA-Z0-9._:-]{2,64}$/;
const DIGITS = /^\d{4,20}$/;
const DOMAIN = /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

function parseOrigin(raw: string): string | undefined {
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:" ? u.origin : undefined;
  } catch {
    return undefined;
  }
}

function allow(ctx: Ctx, directive: "script-src" | "connect-src" | "img-src" | "frame-src", ...origins: string[]) {
  const target = ctx.res.csp[directive];
  for (const o of origins) target[o] = true;
}

const inlineJs = (ctx: Ctx, code: string) => ctx.res.html.inlineScripts.set(code, { type: "text/javascript" });

function splitPipe(value: string): [string, string] {
  const i = value.indexOf("|");
  return i === -1 ? [value.trim(), ""] : [value.slice(0, i).trim(), value.slice(i + 1).trim()];
}

function extractPairAttr(v: string, keyAttr: string, defaultSrc: string): string {
  if (!v.includes("<")) return v;
  const key = htmlAttr(v, keyAttr);
  if (!key) return v;
  const src = htmlAttr(v, "src");
  return src && src !== defaultSrc ? `${key}|${src}` : key;
}

const BUILTIN_SERVICES: readonly ServiceDef[] = [
  // Analytics
  {
    id: "ga4",
    label: "Google Analytics 4",
    group: "analytics",
    placeholder: "G-XXXXXXXXXX (or paste gtag snippet)",
    url: "https://analytics.google.com/",
    detect: /\bG-[A-Z0-9]{6,20}\b/i,
    extract: (v) => v.match(/\b(G-[A-Z0-9]{4,20})\b/i)?.[1]?.toUpperCase() ?? v,
    validate: (v) => /^G-[A-Z0-9]{4,20}$/i.test(v),
    apply: (ctx, id) => {
      ctx.res.html.head += `<script async src="https://www.googletagmanager.com/gtag/js?id=${hee(id)}"></script>\n`;
      inlineJs(ctx, `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag("js",new Date());gtag("config",${JSON.stringify(id)});`);
      allow(ctx, "script-src", "https://www.googletagmanager.com");
      allow(ctx, "connect-src", "https://www.google-analytics.com", "https://*.google-analytics.com", "https://*.analytics.google.com", "https://www.googletagmanager.com");
      allow(ctx, "img-src", "https://www.google-analytics.com", "https://www.googletagmanager.com");
    },
  },
  {
    id: "gtm",
    label: "Google Tag Manager",
    group: "analytics",
    placeholder: "GTM-XXXXXXX (or paste GTM snippet)",
    url: "https://tagmanager.google.com/",
    detect: /\bGTM-[A-Z0-9]{4,16}\b/i,
    extract: (v) => v.match(/\b(GTM-[A-Z0-9]{4,16})\b/i)?.[1]?.toUpperCase() ?? v,
    validate: (v) => /^GTM-[A-Z0-9]{4,16}$/i.test(v),
    apply: (ctx, id) => {
      inlineJs(ctx, `(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({"gtm.start":new Date().getTime(),event:"gtm.js"});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!="dataLayer"?"&l="+l:"";j.async=true;j.src="https://www.googletagmanager.com/gtm.js?id="+i+dl;f.parentNode.insertBefore(j,f);})(window,document,"script","dataLayer",${JSON.stringify(id)});`);
      allow(ctx, "script-src", "https://www.googletagmanager.com");
      allow(ctx, "connect-src", "https://www.googletagmanager.com", "https://www.google-analytics.com");
      allow(ctx, "img-src", "https://www.googletagmanager.com");
      allow(ctx, "frame-src", "https://www.googletagmanager.com");
    },
  },
  {
    id: "matomo",
    label: "Matomo",
    group: "analytics",
    placeholder: "https://matomo.example.com|1 (or paste snippet)",
    hint: "Format: baseUrl|siteId",
    url: "https://matomo.org/",
    detect: /_paq[\s\S]*setSiteId/,
    extract: (v) => {
      const u = v.match(/var\s+u\s*=\s*["']([^"']+)["']/)?.[1];
      const id = v.match(/setSiteId['"]\s*,\s*['"]?(\d+)['"]?/)?.[1];
      return u && id ? `${u.startsWith("//") ? "https:" + u : u}|${id}` : v;
    },
    validate: (v) => {
      const [url, siteId] = splitPipe(v);
      return !!parseOrigin(url) && /^\d+$/.test(siteId);
    },
    apply: (ctx, value) => {
      const [rawUrl, siteId] = splitPipe(value);
      const base = rawUrl.endsWith("/") ? rawUrl : rawUrl + "/";
      const origin = parseOrigin(base)!;
      inlineJs(ctx, `var _paq=window._paq=window._paq||[];_paq.push(["trackPageView"]);_paq.push(["enableLinkTracking"]);(function(){var u=${JSON.stringify(base)};_paq.push(["setTrackerUrl",u+"matomo.php"]);_paq.push(["setSiteId",${JSON.stringify(siteId)}]);var d=document,g=d.createElement("script"),s=d.getElementsByTagName("script")[0];g.async=true;g.src=u+"matomo.js";s.parentNode.insertBefore(g,s);})();`);
      allow(ctx, "script-src", origin);
      allow(ctx, "connect-src", origin);
      allow(ctx, "img-src", origin);
    },
  },
  {
    id: "plausible",
    label: "Plausible Analytics",
    group: "analytics",
    placeholder: "example.com (or paste <script> tag)",
    url: "https://plausible.io/",
    detect: /\bdata-domain\s*=/i,
    extract: (v) => extractPairAttr(v, "data-domain", "https://plausible.io/js/script.js"),
    validate: (v) => {
      const [domain, src] = splitPipe(v);
      return DOMAIN.test(domain) && (!src || !!parseOrigin(src));
    },
    apply: (ctx, value) => {
      const [domain, customSrc] = splitPipe(value);
      const src = customSrc || "https://plausible.io/js/script.js";
      const origin = parseOrigin(src)!;
      ctx.res.html.head += `<script defer data-domain="${hee(domain)}" src="${hee(src)}"></script>\n`;
      allow(ctx, "script-src", origin);
      allow(ctx, "connect-src", origin);
    },
  },
  {
    id: "umami",
    label: "Umami Analytics",
    group: "analytics",
    placeholder: "website-id|https://cloud.umami.is/script.js",
    hint: "Format: websiteId or websiteId|scriptUrl",
    url: "https://umami.is/",
    detect: /\bdata-website-id\s*=/i,
    extract: (v) => extractPairAttr(v, "data-website-id", "https://cloud.umami.is/script.js"),
    validate: (v) => {
      const [id, src] = splitPipe(v);
      return SAFE_ID.test(id) && (!src || !!parseOrigin(src));
    },
    apply: (ctx, value) => {
      const [id, customSrc] = splitPipe(value);
      const src = customSrc || "https://cloud.umami.is/script.js";
      const origin = parseOrigin(src)!;
      ctx.res.html.head += `<script defer data-website-id="${hee(id)}" src="${hee(src)}"></script>\n`;
      allow(ctx, "script-src", origin);
      allow(ctx, "connect-src", origin);
    },
  },
  {
    id: "fathom",
    label: "Fathom Analytics",
    group: "analytics",
    placeholder: "ABCDEFGH (or paste <script> tag)",
    url: "https://usefathom.com/",
    detect: /usefathom\.com/i,
    extract: (v) => v.includes("<") ? (htmlAttr(v, "data-site") || v) : v,
    validate: (v) => /^[A-Z0-9]{4,16}$/.test(v),
    apply: (ctx, id) => {
      ctx.res.html.head += `<script defer src="https://cdn.usefathom.com/script.js" data-site="${hee(id)}"></script>\n`;
      allow(ctx, "script-src", "https://cdn.usefathom.com");
      allow(ctx, "connect-src", "https://cdn.usefathom.com");
      allow(ctx, "img-src", "https://cdn.usefathom.com");
    },
  },
  {
    id: "simpleanalytics",
    label: "Simple Analytics",
    group: "analytics",
    placeholder: "enabled (or custom script URL)",
    url: "https://simpleanalytics.com/",
    detect: /simpleanalyticscdn\.com/i,
    extract: (v) => v.includes("<") ? (htmlAttr(v, "src") || "enabled") : v,
    validate: (v) => v === "enabled" || v === "true" || v === "1" || !!parseOrigin(v),
    apply: (ctx, value) => {
      const src = parseOrigin(value) ? value : "https://scripts.simpleanalyticscdn.com/latest.js";
      const origin = parseOrigin(src)!;
      ctx.res.html.head += `<script async defer src="${hee(src)}"></script>\n`;
      allow(ctx, "script-src", origin);
      allow(ctx, "connect-src", "https://queue.simpleanalyticscdn.com", origin);
      allow(ctx, "img-src", "https://queue.simpleanalyticscdn.com");
    },
  },
  {
    id: "pirsch",
    label: "Pirsch Analytics",
    group: "analytics",
    placeholder: "Identification code (or paste <script> tag)",
    url: "https://pirsch.io/",
    detect: /pirsch\.io/i,
    extract: (v) => v.includes("<") ? (htmlAttr(v, "data-code") || v) : v,
    validate: (v) => SAFE_ID.test(v),
    apply: (ctx, code) => {
      ctx.res.html.head += `<script defer src="https://api.pirsch.io/pa.js" id="pianjs" data-code="${hee(code)}"></script>\n`;
      allow(ctx, "script-src", "https://api.pirsch.io");
      allow(ctx, "connect-src", "https://api.pirsch.io");
    },
  },
  {
    id: "goatcounter",
    label: "GoatCounter",
    group: "analytics",
    placeholder: "https://mysite.goatcounter.com/count",
    url: "https://www.goatcounter.com/",
    detect: /goatcounter/i,
    extract: (v) => v.includes("<") ? (htmlAttr(v, "data-goatcounter") || v) : v,
    validate: (v) => !!parseOrigin(v),
    apply: (ctx, endpoint) => {
      const origin = parseOrigin(endpoint)!;
      ctx.res.html.head += `<script async data-goatcounter="${hee(endpoint)}" src="https://gc.zgo.at/count.js"></script>\n`;
      allow(ctx, "script-src", "https://gc.zgo.at");
      allow(ctx, "connect-src", origin);
      allow(ctx, "img-src", origin);
    },
  },
  {
    id: "posthog",
    label: "PostHog",
    group: "analytics",
    placeholder: "phc_xxx|https://eu.i.posthog.com",
    hint: "Format: projectKey or projectKey|apiHost",
    url: "https://posthog.com/",
    detect: /posthog\.init\(/,
    extract: (v) => {
      const key = v.match(/posthog\.init\(\s*["']([^"']+)["']/)?.[1];
      if (!key) return v;
      const host = v.match(/api_host\s*:\s*["']([^"']+)["']/)?.[1];
      return host ? `${key}|${host}` : key;
    },
    validate: (v) => {
      const [key, host] = splitPipe(v);
      return SAFE_ID.test(key) && (!host || !!parseOrigin(host));
    },
    apply: (ctx, value) => {
      const [key, rawHost] = splitPipe(value);
      const host = rawHost || "https://eu.i.posthog.com";
      const origin = parseOrigin(host)!;
      const assetsOrigin = parseOrigin(host.replace(".i.posthog.com", "-assets.i.posthog.com")) ?? origin;
      inlineJs(ctx, `!function(t,e){var o,n,p,r;e.__SV||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.async=!0,p.src=s.api_host.replace(".i.posthog.com","-assets.i.posthog.com")+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="capture identify alias people.set people.set_once reset".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);posthog.init(${JSON.stringify(key)},{api_host:${JSON.stringify(host)}});`);
      allow(ctx, "script-src", origin, assetsOrigin);
      allow(ctx, "connect-src", origin, assetsOrigin);
    },
  },
  {
    id: "cloudflare",
    label: "Cloudflare Web Analytics",
    group: "analytics",
    placeholder: "Beacon token (or paste <script> tag)",
    url: "https://dash.cloudflare.com/",
    detect: /cloudflareinsights\.com/i,
    extract: (v) => v.match(/"token"\s*:\s*"([a-f0-9]{16,64})"/i)?.[1] ?? v,
    validate: (v) => /^[a-f0-9]{16,64}$/i.test(v),
    apply: (ctx, token) => {
      ctx.res.html.head += `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon="${hee(JSON.stringify({ token }))}"></script>\n`;
      allow(ctx, "script-src", "https://static.cloudflareinsights.com");
      allow(ctx, "connect-src", "https://cloudflareinsights.com");
    },
  },

  // Heatmaps & session replay
  {
    id: "clarity",
    label: "Microsoft Clarity",
    group: "heatmaps",
    placeholder: "Project ID (or paste Clarity snippet)",
    url: "https://clarity.microsoft.com/",
    detect: /clarity\.ms/i,
    extract: (v) => v.match(/["']clarity["']\s*,\s*["']script["']\s*,\s*["']([a-zA-Z0-9]{6,20})["']/)?.[1] ?? v,
    validate: (v) => /^[a-zA-Z0-9]{6,20}$/.test(v),
    apply: (ctx, id) => {
      inlineJs(ctx, `(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script",${JSON.stringify(id)});`);
      allow(ctx, "script-src", "https://www.clarity.ms", "https://scripts.clarity.ms");
      allow(ctx, "connect-src", "https://www.clarity.ms", "https://*.clarity.ms");
      allow(ctx, "img-src", "https://www.clarity.ms", "https://*.clarity.ms", "https://c.bing.com");
    },
  },
  {
    id: "hotjar",
    label: "Hotjar",
    group: "heatmaps",
    placeholder: "Site ID (number or paste Hotjar snippet)",
    url: "https://insights.hotjar.com/",
    detect: /hotjar\.com/i,
    extract: (v) => v.match(/hjid\s*:\s*(\d{4,20})/)?.[1] ?? v,
    validate: (v) => DIGITS.test(v),
    apply: (ctx, id) => {
      inlineJs(ctx, `(function(h,o,t,j,a,r){h.hj=h.hj||function(){(h.hj.q=h.hj.q||[]).push(arguments)};h._hjSettings={hjid:${Number(id)},hjsv:6};a=o.getElementsByTagName("head")[0];r=o.createElement("script");r.async=1;r.src=t+h._hjSettings.hjid+j+h._hjSettings.hjsv;a.appendChild(r);})(window,document,"https://static.hotjar.com/c/hotjar-",".js?sv=");`);
      allow(ctx, "script-src", "https://static.hotjar.com", "https://script.hotjar.com");
      allow(ctx, "connect-src", "https://*.hotjar.com", "https://*.hotjar.io", "wss://*.hotjar.com");
      allow(ctx, "img-src", "https://static.hotjar.com", "https://script.hotjar.com");
      allow(ctx, "frame-src", "https://vars.hotjar.com");
    },
  },

  // Marketing & conversion pixels
  {
    id: "google_ads",
    label: "Google Ads Tag",
    group: "marketing",
    placeholder: "AW-XXXXXXXXX (or paste gtag snippet)",
    url: "https://ads.google.com/",
    detect: /\bAW-\d{6,16}\b/i,
    extract: (v) => v.match(/\b(AW-\d{6,16})\b/i)?.[1]?.toUpperCase() ?? v,
    validate: (v) => /^AW-\d{6,16}$/i.test(v),
    apply: (ctx, id) => {
      ctx.res.html.head += `<script async src="https://www.googletagmanager.com/gtag/js?id=${hee(id)}"></script>\n`;
      inlineJs(ctx, `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag("js",new Date());gtag("config",${JSON.stringify(id)});`);
      allow(ctx, "script-src", "https://www.googletagmanager.com", "https://googleads.g.doubleclick.net");
      allow(ctx, "connect-src", "https://www.googletagmanager.com", "https://www.google.com", "https://googleads.g.doubleclick.net");
      allow(ctx, "img-src", "https://www.google.com", "https://googleads.g.doubleclick.net");
    },
  },
  {
    id: "meta_pixel",
    label: "Meta Pixel (Facebook)",
    group: "marketing",
    placeholder: "Pixel ID (number or paste Pixel snippet)",
    url: "https://business.facebook.com/events_manager",
    detect: /fbq\(/,
    extract: (v) => v.match(/fbq\(\s*["']init["']\s*,\s*["'](\d{4,20})["']/)?.[1] ?? v,
    validate: (v) => DIGITS.test(v),
    apply: (ctx, id) => {
      inlineJs(ctx, `!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version="2.0";n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,"script","https://connect.facebook.net/en_US/fbevents.js");fbq("init",${JSON.stringify(id)});fbq("track","PageView");`);
      allow(ctx, "script-src", "https://connect.facebook.net");
      allow(ctx, "connect-src", "https://www.facebook.com", "https://connect.facebook.net");
      allow(ctx, "img-src", "https://www.facebook.com");
    },
  },
  {
    id: "linkedin",
    label: "LinkedIn Insight Tag",
    group: "marketing",
    placeholder: "Partner ID (number or paste snippet)",
    url: "https://www.linkedin.com/campaignmanager/",
    detect: /licdn\.com|_linkedin_partner_id/i,
    extract: (v) => v.match(/(?:_linkedin_partner_id\s*=\s*|push\(\s*)["']?(\d{4,20})["']?/)?.[1] ?? v,
    validate: (v) => DIGITS.test(v),
    apply: (ctx, id) => {
      inlineJs(ctx, `window._linkedin_data_partner_ids=window._linkedin_data_partner_ids||[];window._linkedin_data_partner_ids.push(${JSON.stringify(id)});(function(l){if(!l){window.lintrk=function(a,b){window.lintrk.q.push([a,b])};window.lintrk.q=[]}var s=document.getElementsByTagName("script")[0],b=document.createElement("script");b.type="text/javascript";b.async=true;b.src="https://snap.licdn.com/li.lms-analytics/insight.min.js";s.parentNode.insertBefore(b,s);})(window.lintrk);`);
      allow(ctx, "script-src", "https://snap.licdn.com");
      allow(ctx, "connect-src", "https://px.ads.linkedin.com", "https://snap.licdn.com");
      allow(ctx, "img-src", "https://px.ads.linkedin.com");
    },
  },
  {
    id: "tiktok_pixel",
    label: "TikTok Pixel",
    group: "marketing",
    placeholder: "Pixel ID (or paste TikTok snippet)",
    url: "https://ads.tiktok.com/",
    detect: /ttq\.load\(/,
    extract: (v) => v.match(/ttq\.load\(\s*["']([A-Z0-9]{8,32})["']/i)?.[1] ?? v,
    validate: (v) => /^[A-Z0-9]{8,32}$/i.test(v),
    apply: (ctx, id) => {
      inlineJs(ctx, `!function(w,d,t){w.TiktokAnalyticsObject=t;var ttq=w[t]=w[t]||[];ttq.methods=["page","track","identify","instances","debug","on","off","once","ready","alias","group","enableCookie","disableCookie"];ttq.setAndDefer=function(t,e){t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}};for(var i=0;i<ttq.methods.length;i++)ttq.setAndDefer(ttq,ttq.methods[i]);ttq.load=function(e,n){var i="https://analytics.tiktok.com/i18n/pixel/events.js";ttq._i=ttq._i||{};ttq._i[e]=[];ttq._i[e]._u=i;ttq._t=ttq._t||{};ttq._t[e]=+new Date;ttq._o=ttq._o||{};ttq._o[e]=n||{};var o=d.createElement("script");o.type="text/javascript";o.async=!0;o.src=i+"?sdkid="+e+"&lib="+t;var a=d.getElementsByTagName("script")[0];a.parentNode.insertBefore(o,a)};ttq.load(${JSON.stringify(id)});ttq.page();}(window,document,"ttq");`);
      allow(ctx, "script-src", "https://analytics.tiktok.com");
      allow(ctx, "connect-src", "https://analytics.tiktok.com");
      allow(ctx, "img-src", "https://analytics.tiktok.com");
    },
  },
  {
    id: "pinterest_tag",
    label: "Pinterest Tag",
    group: "marketing",
    placeholder: "Tag ID (number or paste snippet)",
    url: "https://ads.pinterest.com/",
    detect: /pintrk\(/,
    extract: (v) => v.match(/pintrk\(\s*["']load["']\s*,\s*["'](\d{4,20})["']/)?.[1] ?? v,
    validate: (v) => DIGITS.test(v),
    apply: (ctx, id) => {
      inlineJs(ctx, `!function(e){if(!window.pintrk){window.pintrk=function(){window.pintrk.queue.push(Array.prototype.slice.call(arguments))};var n=window.pintrk;n.queue=[];n.version="3.0";var t=document.createElement("script");t.async=!0;t.src=e;var r=document.getElementsByTagName("script")[0];r.parentNode.insertBefore(t,r)}}("https://s.pinimg.com/ct/core.js");pintrk("load",${JSON.stringify(id)});pintrk("page");`);
      allow(ctx, "script-src", "https://s.pinimg.com");
      allow(ctx, "connect-src", "https://ct.pinterest.com", "https://s.pinimg.com");
      allow(ctx, "img-src", "https://ct.pinterest.com");
    },
  },
  {
    id: "microsoft_uet",
    label: "Microsoft Advertising (UET)",
    group: "marketing",
    placeholder: "Tag ID (number or paste UET snippet)",
    url: "https://ads.microsoft.com/",
    detect: /bat\.bing\.com|uetq/i,
    extract: (v) => v.match(/\bti\s*:\s*["'](\d{4,20})["']/)?.[1] ?? v,
    validate: (v) => DIGITS.test(v),
    apply: (ctx, id) => {
      inlineJs(ctx, `(function(w,d,t,r,u){var f,n,i;w[u]=w[u]||[],f=function(){var o={ti:${JSON.stringify(id)}};o.q=w[u],w[u]=new UET(o),w[u].push("pageLoad")},n=d.createElement(t),n.src=r,n.async=1,n.onload=n.onreadystatechange=function(){var s=this.readyState;s&&s!=="loaded"&&s!=="complete"||(f(),n.onload=n.onreadystatechange=null)},i=d.getElementsByTagName(t)[0],i.parentNode.insertBefore(n,i)})(window,document,"script","https://bat.bing.com/bat.js","uetq");`);
      allow(ctx, "script-src", "https://bat.bing.com");
      allow(ctx, "connect-src", "https://bat.bing.com");
      allow(ctx, "img-src", "https://bat.bing.com");
    },
  },
  {
    id: "snap_pixel",
    label: "Snapchat Pixel",
    group: "marketing",
    placeholder: "Pixel UUID (or paste snaptr snippet)",
    url: "https://ads.snapchat.com/",
    detect: /snaptr\(/,
    extract: (v) => v.match(/snaptr\(\s*["']init["']\s*,\s*["']([a-f0-9-]{16,64})["']/i)?.[1] ?? v,
    validate: (v) => /^[a-f0-9-]{16,64}$/i.test(v),
    apply: (ctx, id) => {
      inlineJs(ctx, `(function(e,t,n){if(e.snaptr)return;var a=e.snaptr=function(){a.handleRequest?a.handleRequest.apply(a,arguments):a.queue.push(arguments)};a.queue=[];var s="script",r=t.createElement(s);r.async=!0;r.src=n;var u=t.getElementsByTagName(s)[0];u.parentNode.insertBefore(r,u);})(window,document,"https://sc-static.net/scevent.min.js");snaptr("init",${JSON.stringify(id)});snaptr("track","PAGE_VIEW");`);
      allow(ctx, "script-src", "https://sc-static.net");
      allow(ctx, "connect-src", "https://tr.snapchat.com", "https://sc-static.net");
      allow(ctx, "img-src", "https://tr.snapchat.com");
    },
  },
  {
    id: "reddit_pixel",
    label: "Reddit Pixel",
    group: "marketing",
    placeholder: "Account ID (t2_… or paste rdt snippet)",
    url: "https://ads.reddit.com/",
    detect: /redditstatic\.com|rdt\(/i,
    extract: (v) => v.match(/rdt\(\s*["']init["']\s*,\s*["']([a-zA-Z0-9_-]{4,40})["']/)?.[1] ?? v,
    validate: (v) => /^[a-zA-Z0-9_-]{4,40}$/.test(v),
    apply: (ctx, id) => {
      inlineJs(ctx, `!function(w,d){if(!w.rdt){var p=w.rdt=function(){p.sendEvent?p.sendEvent.apply(p,arguments):p.callQueue.push(arguments)};p.callQueue=[];var t=d.createElement("script");t.src="https://www.redditstatic.com/ads/pixel.js",t.async=!0;var s=d.getElementsByTagName("script")[0];s.parentNode.insertBefore(t,s)}}(window,document);rdt("init",${JSON.stringify(id)});rdt("track","PageVisit");`);
      allow(ctx, "script-src", "https://www.redditstatic.com");
      allow(ctx, "connect-src", "https://alb.reddit.com", "https://www.redditstatic.com");
      allow(ctx, "img-src", "https://alb.reddit.com");
    },
  },
];

const extraServices = new WeakMap<App, Map<string, ServiceDef>>();

/** Registers an additional tracking/webmaster service on an app instance. */
export function registerService(app: App, def: ServiceDef): void {
  extraServices.getOrInsertComputed(app, () => new Map()).set(def.id, def);
}

/** All built-in and app-registered services. */
export function services(app: App): ServiceDef[] {
  const custom = extraServices.get(app);
  if (!custom?.size) return [...BUILTIN_SERVICES];
  const map = new Map<string, ServiceDef>(BUILTIN_SERVICES.map((s) => [s.id, s]));
  for (const [id, def] of custom) map.set(id, def);
  return [...map.values()];
}

/** Lookup a single service definition by id. */
export function serviceById(app: App, id: string): ServiceDef | undefined {
  return extraServices.get(app)?.get(id) ?? BUILTIN_SERVICES.find((s) => s.id === id);
}

/** Extracts a clean config value when a user pastes a full provider <script> snippet. */
export function extractServiceValue(app: App, id: string, raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  const def = serviceById(app, id);
  return def?.extract ? def.extract(trimmed).trim() : trimmed;
}

/** Detects a known service from a pasted snippet or distinctive ID. */
export function detectServiceSnippet(app: App, raw: string): DetectedSnippet | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  for (const def of services(app)) {
    if (!def.detect?.test(trimmed)) continue;
    const val = (def.extract ? def.extract(trimmed) : trimmed).trim();
    if (val && def.validate(val)) return { kind: "service", id: def.id, value: val, label: def.label };
  }
  return undefined;
}

/** Injects all configured, valid services into the HTML response and updates CSP. */
export function applyServices(ctx: Ctx, values: Record<string, string>): void {
  for (const [id, raw] of Object.entries(values)) {
    const val = String(raw ?? "").trim();
    if (!val) continue;
    const def = serviceById(ctx.app, id);
    if (!def || !def.validate(val)) continue;
    def.apply(ctx, val);
  }
}
