import { html } from "@qino/qino";

import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    variant: { type: "string", enum: ["note", "info", "tip", "warning", "danger"], default: "info", description: "Visual callout style." },
  },
};

const ICONS: Record<string, string> = {
  note: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/></svg>`,
  info: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>`,
  tip: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2Z"/></svg>`,
  warning: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4M12 17h.01"/></svg>`,
  danger: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/></svg>`,
};

function render(node: Node) {
  const variant = String(node.settings.variant() || "info");
  const icon = ICONS[variant] ?? ICONS.info;
  const title = node.cms.text(node, "title", { tag: "strong", if: true });
  const body = node.cms.text(node, "body", { tag: "div" });
  return html.async`<aside class="wp-callout u2-width -${variant}" role=note>
    <span class=-icon aria-hidden=true>${html.raw(icon)}</span>
    <div class=-content>${title}${body}</div>
  </aside>`;
}

export const cms = {
  node: {
    render,
    settingsSchema,
    css: ["pub/main.css"],
  },
};
