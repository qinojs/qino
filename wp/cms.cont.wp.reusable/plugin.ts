import { Access, html, s } from "@qino/qino";
import { cms as getCms } from "@qino/qino/cms";

import type { ApiTree, App, Ctx } from "@qino/qino";
import type { CMS, Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    slug: { type: "string", default: "", description: "Slug of the synced reusable block under system/reusable/." },
  },
};

const activeSlugs = new WeakMap<Ctx, Set<string>>();

function cleanSlug(raw: string): string {
  return raw.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
}

async function ensureLibrary(cm: CMS): Promise<Node> {
  const existing = await cm.nodeByPath(["system", "reusable"]);
  if (existing) return existing;
  const root = await cm.node(1);
  const system = await cm.nodeByPath(["system"]) ?? await root.child("system", { access: 1, visible: false, searchable: false });
  const lib = await system.child("reusable", { access: 1, visible: false, searchable: false });
  await lib.title("en", "Reusable Blocks");
  await lib.title("de", "Wiederverwendbare Blöcke");
  return lib;
}

export async function ensureReusableBlock(
  app: App,
  rawSlug: string,
  title?: string,
  initialHtml?: string,
): Promise<Node> {
  const cm = getCms(app);
  const slug = cleanSlug(rawSlug) || "block";
  const lib = await ensureLibrary(cm);
  let block = await cm.nodeByPath(["system", "reusable", slug]);
  if (!block) {
    block = await lib.child(slug, { access: 1, visible: false, searchable: false });
    await block.title("en", (title || slug).trim());
    const flex = await block.cont("main", "cms.cont.flexible");
    const text = await flex.createCont({ module: "cms.cont.text" });
    await (await text.text("main")).lang("en").set(
      initialHtml ?? `<p><strong>${title || slug}</strong> — Edit this synced block once to update it everywhere.</p>`,
    );
  }
  return block;
}

async function listBlocks(cm: CMS): Promise<{ id: number; slug: string; title: string; url: string }[]> {
  const lib = await cm.nodeByPath(["system", "reusable"]);
  if (!lib) return [];
  const out: { id: number; slug: string; title: string; url: string }[] = [];
  for (const [, child] of await lib.children()) {
    const slug = String(child.vs.name ?? "").trim();
    if (!slug) continue;
    const title = (await (await child.title()).string()) || slug;
    const url = await child.url();
    out.push({ id: child.id, slug, title, url });
  }
  return out.sort((a, b) => a.title.localeCompare(b.title));
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { t } = node.app;
  const edit = await node.edit();
  let slug = cleanSlug(String(node.settings.slug() || ""));

  if (edit && vars.select_reusable && typeof vars.target_slug === "string") {
    slug = cleanSlug(vars.target_slug);
    node.settings.slug(slug);
  }
  if (edit && vars.create_reusable && typeof vars.new_title === "string" && vars.new_title.trim()) {
    const title = vars.new_title.trim();
    slug = cleanSlug(String(vars.new_slug || title)) || `block-${Date.now()}`;
    await ensureReusableBlock(node.app, slug, title);
    node.settings.slug(slug);
  }

  let content = html``;
  let blockUrl = "";

  if (slug) {
    let seen = activeSlugs.get(ctx);
    if (!seen) {
      seen = new Set();
      activeSlugs.set(ctx, seen);
    }
    if (seen.has(slug)) {
      return edit ? html.async`<div class=wp-reusable><small>${t`Recursive reusable block reference skipped`}: <code>${slug}</code></small></div>` : html``;
    }
    seen.add(slug);
    try {
      const blockPage = await node.cms.nodeByPath(["system", "reusable", slug]);
      if (blockPage) {
        blockUrl = await blockPage.url();
        const flex = await blockPage.cont("main", "cms.cont.flexible");
        content = await flex.html();
      }
    } finally {
      seen.delete(slug);
    }
  }

  if (!edit) {
    if (!slug) return html``;
    return html`<div class="wp-reusable u2-width" data-slug="${slug}">${content}</div>`;
  }

  const blocks = await listBlocks(node.cms);
  const options = blocks.map((b) =>
    html`<option value="${b.slug}"${b.slug === slug ? html` selected` : ""}>${b.title} (${b.slug})</option>`
  );

  return html.async`<div class="wp-reusable u2-width" data-slug="${slug}">
    ${content}
    <details style="margin-top:.75rem;padding:.5rem .75rem;border:1px dashed color-mix(in srgb,currentColor 30%,transparent);border-radius:.375rem;font-size:.875rem">
      <summary style="cursor:pointer;font-weight:600">${t`Synced Reusable Block`}${slug ? html` · <code>${slug}</code>` : ""}</summary>
      <div style="display:grid;gap:.65rem;margin-top:.65rem">
        ${blockUrl ? html.async`<div><a href="${blockUrl}?cms_editmode=1">${t`Open synced block in visual editor`} →</a></div>` : ""}
        ${blocks.length ? html.async`<form method=post style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:center">${node.cms.formFields(node)}
          <select name=target_slug>${options}</select>
          <button name=select_reusable value=1>${t`Use Selected`}</button>
        </form>` : ""}
        <form method=post style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:center">${node.cms.formFields(node)}
          <input name=new_title required placeholder="${t`New synced block title`}">
          <input name=new_slug placeholder="${t`slug (optional)`}">
          <button name=create_reusable value=1>${t`Create & Embed`}</button>
        </form>
      </div>
    </details>
  </div>`;
}

export const cms = { node: { render, settingsSchema } };

export const api: ApiTree = {
  blocks: {
    get: {
      description: "List synced reusable blocks from system/reusable",
      access: Access.SUPERUSER,
      execute: (_args: unknown, ctx: Ctx) => listBlocks(getCms(ctx.app)),
    },
    post: {
      description: "Create a synced reusable block under system/reusable",
      access: Access.SUPERUSER,
      input: s.object({ slug: s.string(), title: s.string(), body: s.optional(s.string()) }),
      execute: async ({ slug, title, body }: { slug: string; title: string; body?: string }, ctx: Ctx) => {
        const block = await ensureReusableBlock(ctx.app, slug, title, body);
        return { id: block.id, slug: String(block.vs.name ?? slug), url: await block.url() };
      },
    },
  },
};
