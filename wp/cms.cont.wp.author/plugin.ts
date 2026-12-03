import { html } from "@qino/qino";
import { jsonLd } from "@qino/qino/seo";

import type { Ctx, Row } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    blogUrl: { type: "string", default: "", description: "Optional blog URL for linking to the author's archive (?wp_author=<id>)." },
  },
};

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const { db } = node.app;
  const page = await node.page();
  const meta = await db.row`SELECT author_id FROM wp_page_meta WHERE page_id = ${page.id}`;
  const authorId = Number(meta?.author_id ?? 0);
  if (!authorId) return html``;

  const user = await db.row<Row>`SELECT * FROM usr WHERE id = ${authorId}`;
  if (!user) return html``;

  const fullName = [user.given_name, user.family_name].filter(Boolean).join(" ") || String(user.username);
  const initials = fullName.split(/\s+/).map((w) => w[0]?.toUpperCase() ?? "").join("").slice(0, 2) || "A";
  const count = Number(await db.one`SELECT COUNT(*) FROM wp_page_meta WHERE author_id = ${authorId}`);
  const blogUrl = String(node.settings.blogUrl() || "");

  let avatarUrl = "";
  const imageId = Number(user.image_id ?? 0);
  if (imageId > 0) {
    const file = await node.app.dbFiles.file(imageId).catch(() => undefined);
    if (file && await file.exists()) {
      avatarUrl = await file.url({ w: 96, h: 96, fit: "cover" });
    }
  }

  jsonLd(ctx, {
    "@type": "Person",
    name: fullName,
    ...(avatarUrl ? { image: new URL(avatarUrl, ctx.req.url.origin).href } : {}),
  });

  return html`<aside class="wp-author-box u2-width">
    ${avatarUrl
      ? html`<img class=-avatar src="${avatarUrl}" alt="${fullName}" width=48 height=48 loading=lazy style="object-fit:cover">`
      : html`<div class=-avatar aria-hidden=true>${initials}</div>`}
    <div class=-info>
      <strong>${fullName}</strong>
      <small>${count} post${count === 1 ? "" : "s"}${blogUrl ? html` · <a href="${blogUrl}?wp_author=${authorId}">View all posts</a>` : ""}</small>
    </div>
  </aside>`;
}

export const cms = {
  node: {
    render,
    settingsSchema,
    css: ["pub/main.css"],
  },
};
