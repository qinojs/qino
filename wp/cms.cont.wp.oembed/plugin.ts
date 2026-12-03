import { html } from "@qino/qino";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    url: { type: "string", description: "Media URL (YouTube, Vimeo, Spotify, SoundCloud, TikTok, or CodePen)." },
    title: { type: "string", description: "Accessible iframe title." },
    ratio: { type: "string", enum: ["16/9", "4/3", "1/1", "9/16"], default: "16/9", description: "Aspect ratio of the embed." },
    twoClick: { type: "boolean", default: true, description: "Require a visitor click before loading third-party iframe (privacy-friendly)." },
  },
};

/** Resolve a pasted URL to a safe iframe embed URL and its CSP frame-src origin. */
export function resolveEmbed(rawUrl: string): { src: string; origin: string; provider: string } | undefined {
  let u: URL;
  try { u = new URL(rawUrl.trim()); } catch { return undefined; }
  const host = u.hostname.replace(/^www\./, "").toLowerCase();

  // YouTube (watch, youtu.be, shorts, embed) -> youtube-nocookie.com
  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtube-nocookie.com" || host === "youtu.be") {
    const id = host === "youtu.be"
      ? u.pathname.slice(1).split("/")[0]
      : u.searchParams.get("v") || u.pathname.match(/^\/(?:embed|shorts)\/([^/?#]+)/)?.[1];
    if (id && /^[\w-]{6,20}$/.test(id)) {
      return { src: `https://www.youtube-nocookie.com/embed/${id}`, origin: "https://www.youtube-nocookie.com", provider: "YouTube" };
    }
  }

  // Vimeo
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = u.pathname.match(/\/(?:video\/)?(\d+)/)?.[1];
    if (id) return { src: `https://player.vimeo.com/video/${id}?dnt=1`, origin: "https://player.vimeo.com", provider: "Vimeo" };
  }

  // Spotify
  if (host === "open.spotify.com") {
    const m = u.pathname.match(/^\/(track|album|playlist|episode|show)\/([a-zA-Z0-9]+)/);
    if (m) return { src: `https://open.spotify.com/embed/${m[1]}/${m[2]}`, origin: "https://open.spotify.com", provider: "Spotify" };
  }

  // SoundCloud
  if (host === "soundcloud.com") {
    return {
      src: `https://w.soundcloud.com/player/?url=${encodeURIComponent(u.href)}`,
      origin: "https://w.soundcloud.com",
      provider: "SoundCloud",
    };
  }

  // CodePen
  if (host === "codepen.io") {
    const m = u.pathname.match(/^\/([^/]+)\/pen\/([^/?#]+)/);
    if (m) return { src: `https://codepen.io/${m[1]}/embed/${m[2]}?default-tab=result`, origin: "https://codepen.io", provider: "CodePen" };
  }

  // TikTok
  if (host === "tiktok.com") {
    const m = u.pathname.match(/\/video\/(\d+)/);
    if (m) return { src: `https://www.tiktok.com/embed/v2/${m[1]}`, origin: "https://www.tiktok.com", provider: "TikTok" };
  }

  return undefined;
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in("cms.cont.wp.oembed");
  const rawUrl = String(node.settings.url() ?? "").trim();
  const resolved = rawUrl ? resolveEmbed(rawUrl) : undefined;

  if (!resolved) {
    if (!await node.edit()) return html``;
    return html.async`<div class=wp-oembed-empty>${
      rawUrl ? t`Unsupported embed URL.` : t`Paste a YouTube, Vimeo, Spotify, SoundCloud, TikTok, or CodePen URL in the block settings.`
    }</div>`;
  }

  ctx.res.csp["frame-src"][resolved.origin] = true;
  const title = String(node.settings.title() ?? "").trim() || `${resolved.provider} embed`;
  const ratio = String(node.settings.ratio() || "16/9");
  const twoClick = node.settings.twoClick() ?? true;

  if (twoClick) {
    return html.async`<figure class="wp-oembed u2-width" style="--wp-embed-ratio:${ratio}" data-src="${resolved.src}" data-title="${title}">
      <div class=-facade>
        <p>${t`External content from ${resolved.provider}`}</p>
        <button type=button class=-load>${t`Load ${resolved.provider}`}</button>
        <small><a href="${rawUrl}" target=_blank rel="noopener noreferrer">${t`Open externally`}</a></small>
      </div>
    </figure>`;
  }

  return html`<figure class="wp-oembed u2-width" style="--wp-embed-ratio:${ratio}">
    <iframe src="${resolved.src}" title="${title}" loading=lazy referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>
  </figure>`;
}

export const cms = {
  node: {
    render,
    settingsSchema,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
  },
};
