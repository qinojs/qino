import { html } from "@qino/qino";

import { sitePages } from "../wp.workflow/mod.ts";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    ariaLabel: { type: "string", default: "Navigation", description: "Accessible label for the navigation landmark." },
    mega: { type: "boolean", default: false, description: "Render top-level groups as multi-column mega-menu." },
    items: {
      type: "string",
      default: "[]",
      description: "Stored menu structure (managed visually in edit mode).",
    },
  },
};

type MenuItem = {
  label?: string;
  href?: string;
  pageId?: number;
  target?: string;
  className?: string;
  children?: MenuItem[];
};

function parseItems(raw: unknown): MenuItem[] {
  try {
    const parsed = JSON.parse(String(raw || "[]"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function renderItems(node: Node, items: MenuItem[]): Promise<ReturnType<typeof html>[]> {
  const out = [];
  for (const item of items) {
    let href = String(item.href ?? "").trim();
    if (!href && item.pageId) {
      const targetNode = await node.cms.node(Number(item.pageId));
      if (targetNode.exists() && await targetNode.isReadable()) href = await targetNode.url();
    }
    const label = String(item.label ?? "").trim();
    if (!label) continue;
    const cls = String(item.className ?? "").replace(/[^a-zA-Z0-9 _-]/g, "").trim();
    const blank = item.target === "_blank";
    const sub = Array.isArray(item.children) && item.children.length
      ? html`<ul>${await renderItems(node, item.children)}</ul>`
      : "";
    const safeHref = /^(https?:\/\/|\/|mailto:|tel:|#)/i.test(href) ? href : "";
    out.push(html`<li${cls ? html` class="${cls}"` : ""}>${
      safeHref
        ? html`<a href="${safeHref}"${blank ? html` target=_blank rel="noopener noreferrer"` : ""}>${label}</a>`
        : html`<span>${label}</span>`
    }${sub}</li>`);
  }
  return out;
}

function handleMutation(items: MenuItem[], vars: Record<string, unknown>): boolean {
  if (vars.menu_add) {
    const label = String(vars.item_label ?? "").trim();
    const pageId = Number(vars.item_page || 0);
    const href = String(vars.item_href ?? "").trim();
    if (!label && !pageId) return false;
    const next: MenuItem = { label: label || `Page #${pageId}` };
    if (pageId > 0) next.pageId = pageId;
    else if (href) next.href = href;
    if (vars.item_blank) next.target = "_blank";

    const parentIdx = vars.item_parent !== undefined && vars.item_parent !== "" ? Number(vars.item_parent) : -1;
    if (parentIdx >= 0 && items[parentIdx]) {
      items[parentIdx].children ??= [];
      items[parentIdx].children!.push(next);
    } else {
      items.push(next);
    }
    return true;
  }

  if (typeof vars.menu_del === "string") {
    const [p, c] = vars.menu_del.split(":").map(Number);
    if (!Number.isNaN(c) && items[p]?.children) {
      items[p].children!.splice(c, 1);
      return true;
    }
    if (!Number.isNaN(p) && items[p]) {
      items.splice(p, 1);
      return true;
    }
  }

  if (typeof vars.menu_move === "string") {
    const [dir, path] = vars.menu_move.split("|");
    const delta = dir === "up" ? -1 : 1;
    const [p, c] = path.split(":").map(Number);
    const list = !Number.isNaN(c) ? items[p]?.children : items;
    const idx = !Number.isNaN(c) ? c : p;
    if (list && idx >= 0 && idx + delta >= 0 && idx + delta < list.length) {
      [list[idx], list[idx + delta]] = [list[idx + delta], list[idx]];
      return true;
    }
  }

  return false;
}

async function renderEditor(node: Node, items: MenuItem[]) {
  const { t } = node.app;
  const pages = await sitePages(node.app);
  const pageOptions = await Promise.all(pages.map(async (p) => {
    const title = (await (await p.title()).string()) || `#${p.id}`;
    return html`<option value="${p.id}">${title}</option>`;
  }));
  const groupOptions = items.map((it, i) => html`<option value="${i}">${it.label || `#${i + 1}`}</option>`);

  const rows: ReturnType<typeof html.async>[] = [];
  items.forEach((it, i) => {
    const target = it.pageId ? `Page #${it.pageId}` : (it.href || t`Group`);
    rows.push(html.async`<li class=wp-menu-row>
      <span><b>${it.label}</b> <small style="opacity:.7">(${target}${it.target === "_blank" ? " · new tab" : ""})</small></span>
      <form method=post style="display:flex;gap:.35rem">${node.cms.formFields(node)}
        <button name=menu_move value="up|${i}" class=u2-unstyle title="${t`Move up`}">↑</button>
        <button name=menu_move value="down|${i}" class=u2-unstyle title="${t`Move down`}">↓</button>
        <button name=menu_del value="${i}" class=u2-unstyle title="${t`Remove`}">×</button>
      </form>
    </li>`);
    (it.children ?? []).forEach((sub, j) => {
      const subTarget = sub.pageId ? `Page #${sub.pageId}` : (sub.href || t`Label`);
      rows.push(html.async`<li class="wp-menu-row -sub">
        <span>↳ ${sub.label} <small style="opacity:.7">(${subTarget}${sub.target === "_blank" ? " · new tab" : ""})</small></span>
        <form method=post style="display:flex;gap:.35rem">${node.cms.formFields(node)}
          <button name=menu_move value="up|${i}:${j}" class=u2-unstyle title="${t`Move up`}">↑</button>
          <button name=menu_move value="down|${i}:${j}" class=u2-unstyle title="${t`Move down`}">↓</button>
          <button name=menu_del value="${i}:${j}" class=u2-unstyle title="${t`Remove`}">×</button>
        </form>
      </li>`);
    });
  });

  const dlgId = `wp-menu-${node.id}`;
  return html.async`<div style="margin-top:.5rem">
    <button type=button command=show-modal commandfor="${dlgId}" onclick="if(!('commandForElement' in this))document.getElementById('${dlgId}')?.showModal()">${t`Edit Menu`} (${items.length})</button>
  </div>
  <dialog id="${dlgId}" class=wp-menu-dialog closedby=any aria-labelledby="${dlgId}-t">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:.75rem">
      <h1 id="${dlgId}-t" style="margin:0;font-size:1.05rem">${t`Edit Menu`} (${items.length})</h1>
      <button type=button class=u2-unstyle command=close commandfor="${dlgId}" onclick="if(!('commandForElement' in this))this.closest('dialog')?.close()" aria-label="${t`Close`}">×</button>
    </div>
    ${rows.length ? html.async`<ul class=wp-menu-list>${rows}</ul>` : html.async`<p><small>${t`No menu items yet.`}</small></p>`}
    <form method=post class=wp-menu-add>${node.cms.formFields(node)}
      <label>${t`Label`} <input name=item_label required placeholder="${t`Documentation`}"></label>
      <label>${t`Link to Page`} <select name=item_page><option value="">— ${t`Custom URL / Group`} —</option>${pageOptions}</select></label>
      <label>${t`Or Custom URL`} <input name=item_href placeholder="https://… or /en/…"></label>
      <label>${t`Under Group`} <select name=item_parent><option value="">— ${t`Top level`} —</option>${groupOptions}</select></label>
      <label style="display:flex;align-items:center;gap:.35rem"><input type=checkbox name=item_blank value=1> ${t`New tab`}</label>
      <div><button name=menu_add value=1>${t`Add Item`}</button></div>
    </form>
  </dialog>`;
}

async function render(node: Node, { vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const edit = await node.edit();
  const items = parseItems(node.settings.items());

  if (edit && handleMutation(items, vars)) {
    node.settings.items(JSON.stringify(items));
  }

  const mega = Boolean(node.settings.mega());
  const ariaLabel = String(node.settings.ariaLabel() || "Navigation");
  const rendered = await renderItems(node, items);

  return html.async`<nav class="wp-menu u2-width${mega ? " -mega" : ""}" aria-label="${ariaLabel}">
    ${rendered.length ? html`<ul>${rendered}</ul>` : (edit ? html.async`<p><small>${node.app.t.in("cms.cont.wp.menu")`Empty menu — open "Edit Menu" below to add links.`}</small></p>` : "")}
    ${edit ? await renderEditor(node, items) : ""}
  </nav>`;
}

export const cms = {
  node: {
    render,
    settingsSchema,
    css: ["pub/main.css"],
  },
};
