import { html, inlinePolicy, sanitizeHtml } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { cms_image } from "@qino/qino/cms.image";

import { cart } from "./cart.ts";
import { shopT } from "./shop.ts";

import type { Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Line, Order, Party } from "./rows.ts";

/** A party as an address, a line each. A company is also its `name`: the person is named too, nothing twice. */
export function partyLines(p: Party = {}): string[] {
  const a = p.address, words = (...all: unknown[]) => all.filter(Boolean).join(" ");
  return [...new Set([p.organization, p.name, words(p.givenName, p.familyName)]), a?.streetAddress,
    words(a?.postalCode, a?.addressLocality), a?.addressCountry, p.email, p.telephone].filter(Boolean).map(String);
}

/** A line's description for output: its inline HTML sanitized, a line per row. */
export const descriptionHtml = (text: string): HtmlString =>
  html.raw(sanitizeHtml(String(text ?? ""), inlinePolicy).replaceAll("\n", "<br>"));

/** A line's product image, small; none where the product is gone or not readable (offline). */
export async function lineImage(line: Line): Promise<HtmlString | ""> {
  const node = line.product_id ? await cms(line.$app).node(line.product_id) : undefined;
  const file = node?.exists() && await node.isReadable() ? await node.cms.image(node, { orFirst: true }) : undefined;
  return file ? cms_image(file, { alt: line.name, width: 60 }) : "";
}

/** An order as a table: its lines, what the shop added, tax and total. For the backend and the customer.
 *  `article` shows a line's name its own way, e.g. linked. */
export async function orderTable(order: Order, { article = (line) => line.name }: { article?: (line: Line) => unknown } = {}): Promise<HtmlString> {
  const t = shopT(order.$app);
  const [currency, { rates, total }, lines, extras] = await Promise.all([order.currencyRow(), order.totals(), order.lines(), order.extras()]);
  const money = (v: number) => currency?.show(v) ?? v;
  return html.async`<table class=u2-table>
  <thead><tr>
    <th>
    <th>${t`Article`}
    <th>${t`Quantity`}
    <th>${t`Price`}
    <th>${t`Total`}
  <tbody>${lines.map((l) => html.async`<tr>
    <td class=-image>${lineImage(l)}
    <td>${article(l)}<div class=-description>${l.describe().then(descriptionHtml)}</div>
    <td>${Number(l.quantity)}
    <td>${money(Number(l.price))}
    <td>${money(l.total())}`)}
  <tbody>${extras.map((x) => html`<tr>
    <td colspan=4>${x.name}
    <td>${money(x.price)}`)}
  <tfoot>
    ${rates.filter((r) => r.rate).map((r) => html.async`<tr><th colspan=4>${t`VAT`} ${r.rate}%<td>${money(r.tax)}`)}
    <tr><th colspan=4>${t`Total`}<td>${money(order.status === "cart" ? total : Number(order.total))}
</table>`;
}

const methodSettings = {
  properties: {
    heading: { type: "string", default: "2", description: "Level of the heading (1–6), or no for none." },
    editable: { type: "boolean", default: true, description: "The method can be chosen here; else only the chosen one is shown." },
  },
};

/** A checkout step that chooses a method: those that fit the cart, as the PHP modules showed them.
 *  Delivery says what it costs; `title` is the heading a new page starts with. */
export function methodStep(what: "shipping" | "payment", title: Record<string, string>) {
  const render = async (node: Node, { ctx }: { ctx: Ctx }) => {
    const order = await cart(ctx, false), ships = what === "shipping";
    const methods = order ? await (ships ? order.shippings() : order.payments()) : [];
    if (!order || !methods.length) return html`<form></form>`;
    const [active, currency] = await Promise.all([ships ? order.activeShipping() : order.activePayment(), order.currencyRow()]);
    const edit = await node.settings.editable !== false;
    const heading = String(await node.settings.heading ?? "2");
    const items = methods.filter((m) => edit || m.name === active).map((m) => html.async`<label>
        ${edit ? html`<span><input required type=radio name=method value="${m.name}" ${m.name === active ? "checked" : ""}></span>` : ""}
        <span><span>${m.label}</span>
          ${ships ? order.shippingCost(m.name).then((cost) => currency?.show(cost)) : ""}</span>
      </label>`);
    return html.async`<form shop-choose=${what}>
  ${heading === "no" ? "" : node.cms.text(node, "title", { tag: `h${heading}`, initial: title })}
  <div class=-options>${items}</div>
</form>`;
  };
  return { render, js: ["../cms.shop/pub/shop.js"], settingsSchema: methodSettings };
}
