import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    networks: {
      type: "string",
      default: "native,bluesky,linkedin,whatsapp,email,copy",
      description: "Comma-separated list: native, bluesky, mastodon, linkedin, x, whatsapp, email, copy.",
    },
  },
};

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const page = await node.page();
  const [titleObj, root, seoUrl] = await Promise.all([
    page.showTitle(),
    node.app.url().catch(() => ctx.req.url.origin + ctx.req.appUrl),
    page.urlSeo(ctx.lang),
  ]);
  const title = titleObj.plain(), url = root + seoUrl;
  const encUrl = encodeURIComponent(url);
  const encTitle = encodeURIComponent(title);

  const list = String(node.settings.networks() || "native,bluesky,linkedin,whatsapp,email,copy")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);

  if (list.includes("native")) {
    u2.assets(ctx, ["attr/behavior/behavior.js"]);
  }

  const links: Record<string, { label: string; href: string }> = {
    bluesky: { label: "Bluesky", href: `https://bsky.app/intent/compose?text=${encTitle}%20${encUrl}` },
    mastodon: { label: "Mastodon", href: `https://mastodonshare.com/?text=${encTitle}&url=${encUrl}` },
    linkedin: { label: "LinkedIn", href: `https://www.linkedin.com/sharing/share-offsite/?url=${encUrl}` },
    x: { label: "X", href: `https://x.com/intent/tweet?text=${encTitle}&url=${encUrl}` },
    whatsapp: { label: "WhatsApp", href: `https://wa.me/?text=${encTitle}%20${encUrl}` },
    email: { label: "Email", href: `mailto:?subject=${encTitle}&body=${encUrl}` },
  };

  const items = list.map((key) => {
    if (key === "native") return html`<button type=button u2-behavior=share data-url="${url}" data-title="${title}">Share</button>`;
    if (key === "copy") return html`<button type=button class=-copy data-url="${url}">Copy link</button>`;
    const item = links[key];
    return item ? html`<a href="${item.href}" target=_blank rel="noopener noreferrer">${item.label}</a>` : "";
  });

  return html`<div class="wp-share u2-width" role=group aria-label="Share">${items}</div>`;
}

export const cms = {
  node: {
    render,
    settingsSchema,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
  },
};
