import { html } from "@qino/qino";
import { cmsCtx } from "@qino/qino/cms";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const LANG_NAMES: Record<string, string> = {
  de: "Deutsch",
  fr: "Français",
  en: "English",
  it: "Italiano",
  es: "Español",
  nl: "Nederlands",
  pl: "Polski",
  cs: "Česky",
};

const settingsSchema = {
  properties: {
    type: {
      enum: ["links", "select"],
      description: "Display as linked list or as a select dropdown.",
    },
    hide_active: {
      type: "boolean",
      description: "Hide the currently active language.",
    },
    long_text: {
      type: "boolean",
      description: "Show full language name instead of language code.",
    },
    toPage: {
      type: "integer", minimum: 1,
      description: "Page whose URLs are used for the language links. Leave empty for the current page.",
      "x-html": { tag: "cms-page-input" },
    },
  },
};

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const settings = node.settings;

  const type       = settings.type() || "links";
  const hideActive = settings.hide_active();
  const longText   = settings.long_text();
  const toPageId   = settings.toPage();

  const langs = node.app.languages.all;
  if (langs.length < 2) return html`<span></span>`;

  const page = toPageId ? await node.cms.node(Number(toPageId)) : cmsCtx(ctx).mainNode ?? await node.page();
  const label = (l: string) => longText ? (LANG_NAMES[l] ?? l) : l;

  if (type === "select") {
    return html.async`<select aria-label="${node.app.t`Languages`}">${langs.map((l) =>
      html.async`<option${l === ctx.lang ? " selected" : ""} value="${page.url(l)}" lang="${l}" class="-${l}">${label(l)}`
    )}</select>`;
  }

  // links (default)
  const shown = hideActive ? langs.filter((l) => l !== ctx.lang) : langs;
  if (!shown.length) return html`<span></span>`;
  const items = await Promise.all(shown.map(async (l) => {
    const isActive = l === ctx.lang;
    const cls = `-${l}${isActive ? " -active" : ""}`;
    const ariaLabel = !longText ? html` aria-label="${LANG_NAMES[l] ?? l}"` : "";
    const ariaCurrent = isActive ? " aria-current=page" : "";
    return html`<li><a href="${await page.url(l)}" class="${cls}" lang="${l}" hreflang="${l}"${ariaLabel}${ariaCurrent}><span>${label(l)}</span></a>`;
  }));

  return html.async`<nav aria-label="${node.app.t`Languages`}"><ul>${items}</ul></nav>`;
}

export const cms = {
  node: {
    css: ["pub/main.css"],
    js: ["pub/main.js"],
    render,
    settingsSchema,
  },
};
