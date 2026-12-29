import { AsyncLocalStorage } from "node:async_hooks";
import { Access, hee, html, s } from "@qino/qino";
import { cms as getCms } from "@qino/qino/cms";

import type { ApiTree, App, Ctx } from "@qino/qino";
import type { CMS, Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    slug: { type: "string", default: "", description: "Slug of the synced reusable block under system/reusable/." },
  },
};

/** The blocks around the one being rendered: a block in itself would never end, one beside itself is fine. */
const nesting = new AsyncLocalStorage<string[]>();

export function cleanSlug(raw: string): string {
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
  lang?: string,
): Promise<Node> {
  const cm = getCms(app);
  const slug = cleanSlug(rawSlug) || "block";
  const targetLang = lang || app.languages.def;
  const lib = await ensureLibrary(cm);
  let block = await cm.nodeByPath(["system", "reusable", slug]);
  if (!block) {
    block = await lib.child(slug, { access: 1, visible: false, searchable: false });
    await block.title(targetLang, (title || slug).trim());
    const flex = await block.cont("main", "cms.cont.flexible");
    const text = await flex.createCont({ module: "cms.cont.text" });
    await text.text("main", targetLang,
      initialHtml ?? `<p><strong>${hee(title || slug)}</strong> — Edit this synced block once to update it everywhere.</p>`,
    );
  }
  return block;
}

async function listBlocks(cm: CMS): Promise<{ id: number; slug: string; title: string; url: string }[]> {
  const lib = await cm.nodeByPath(["system", "reusable"]);
  if (!lib) return [];
  const blocks = await Promise.all((await lib.children()).values().map(async (child) => {
    const slug = String(child.vs.name ?? "").trim();
    const [title, url] = slug ? await Promise.all([child.title().then((text) => text.string()), child.url()]) : ["", ""];
    return { id: child.id, slug, title: title || slug, url };
  }));
  return blocks.filter((block) => block.slug).sort((a, b) => a.title.localeCompare(b.title));
}

async function render(node: Node, { vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { t } = node.app;
  const edit = await node.edit();
  let slug = cleanSlug(String(node.settings.slug() || ""));

  if (edit && vars.select_reusable && typeof vars.target_slug === "string") {
    slug = cleanSlug(vars.target_slug);
    await node.settings.slug(slug);
  }
  const title = edit && vars.create_reusable && typeof vars.new_title === "string" ? vars.new_title.trim() : "";
  if (title) {
    slug = cleanSlug(String(vars.new_slug || title)) || `block-${Date.now()}`;
    await ensureReusableBlock(node.app, slug, title);
    await node.settings.slug(slug);
  }

  let content = html``;
  let blockUrl = "";

  if (slug) {
    const around = nesting.getStore() ?? [];
    if (around.includes(slug)) {
      return edit ? html.async`<div class=wp-reusable><small>${t`Recursive reusable block reference skipped`}: <code>${slug}</code></small></div>` : html``;
    }
    const blockPage = await node.cms.nodeByPath(["system", "reusable", slug]);
    if (blockPage) {
      if (edit) {
        blockUrl = await blockPage.url();
        blockUrl += (blockUrl.includes("?") ? "&" : "?") + "cms_editmode=1";
      }
      const flex = await blockPage.cont("main", "cms.cont.flexible");
      content = await nesting.run([...around, slug], () => flex.html());
    }
  }

  if (!edit) {
    if (!slug) return html``;
    return html`<div class="wp-reusable u2-width" data-slug="${slug}">${content}</div>`;
  }

  const blocks = await listBlocks(node.cms);
  const options = blocks.map((b) =>
    html`<option value="${b.slug}"${b.slug === slug ? " selected" : ""}>${b.title} (${b.slug})</option>`
  );
  const fields = node.cms.formFields(node);
  const dlgId = `wp-reusable-${node.id}`;

  return html.async`<div class="wp-reusable u2-width" data-slug="${slug}">
    ${content}
    <div style="display:flex;gap:.5rem;align-items:center;margin-top:.5rem;font-size:.85rem">
      <button type=button command=show-modal commandfor="${dlgId}">${t`Synced Block`}${slug ? `: ${slug}` : ""}</button>
      ${blockUrl ? html.async`<a href="${blockUrl}">${t`Edit content`} →</a>` : ""}
    </div>
    <dialog id="${dlgId}" closedby=any aria-labelledby="${dlgId}-t" style="width:min(32rem,92vw);padding:1.1rem;border:1px solid color-mix(in srgb,currentColor 20%,transparent);border-radius:var(--radius,.5rem)">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.75rem">
        <h1 id="${dlgId}-t" style="margin:0;font-size:1.05rem">${t`Synced Reusable Block`}</h1>
        <button type=button class=u2-unstyle command=close commandfor="${dlgId}" aria-label="${t`Close`}">×</button>
      </div>
      <div style="display:grid;gap:.85rem">
        ${blockUrl ? html.async`<div><a href="${blockUrl}">${t`Open synced block in visual editor`} →</a></div>` : ""}
        ${blocks.length ? html.async`<form method=post style="display:flex;gap:.5rem;flex-wrap:wrap;align-items:center">${fields}
          <select name=target_slug style="flex:1 1 auto">${options}</select>
          <button name=select_reusable value=1>${t`Use Selected`}</button>
        </form>` : ""}
        <form method=post style="display:grid;gap:.5rem">${fields}
          <input name=new_title required placeholder="${t`New synced block title`}">
          <input name=new_slug placeholder="${t`slug (optional)`}">
          <div><button name=create_reusable value=1>${t`Create & Embed`}</button></div>
        </form>
      </div>
    </dialog>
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
