import { html } from "@qino/qino";
import { country as countryName } from "@qino/qino/locale.country";
import { cart, countries, listen, country as shopCountry, shopT } from "@qino/qino/cms.shop";

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Order, Party } from "@qino/qino/cms.shop";

/** The fields of a party, as fin and schema.org name them; the address ones go under address. */
const FIELDS = ["honorificPrefix", "organization", "givenName", "familyName", "streetAddress", "postalCode", "addressLocality", "addressCountry", "telephone", "email"];
const IN_ADDRESS = new Set(["streetAddress", "postalCode", "addressLocality", "addressCountry"]);
const AUTOCOMPLETE: Record<string, string> = {
  honorificPrefix: "honorific-prefix", organization: "organization", givenName: "given-name", familyName: "family-name",
  streetAddress: "street-address", postalCode: "postal-code", addressLocality: "address-level2", addressCountry: "country", // level1 is the region
  telephone: "tel", email: "email",
};
const REQUIRED = ["honorificPrefix", "givenName", "familyName", "streetAddress", "postalCode", "addressLocality", "addressCountry", "email"];

const required = { type: "object", properties: Object.fromEntries(FIELDS.map((f) => [f, { type: "boolean", default: REQUIRED.includes(f) }])) };
/** Which fields the customer has to fill in, per party: the shop's, not a page's. */
export const settingsSchema = {
  properties: {
    required: { type: "object", properties: { bill: required, ship: { ...required, properties: { ...required.properties, email: { type: "boolean", default: false } } } } },
  },
};

const nodeSettingsSchema = {
  properties: {
    heading: { type: "integer", default: 2, minimum: 1, maximum: 6, description: "Level of the headings (h2)." },
    editable: { type: "boolean", default: true, description: "The address can be changed here; else it is only shown." },
  },
};

const value = (p: Party | undefined, f: string) =>
  String((IN_ADDRESS.has(f) ? p?.address?.[f] : (p as Record<string, unknown> | undefined)?.[f]) ?? "");

/** The fields required here hold the order back on the server too, not only in the form. */
export function init(app: App, { signal }: { signal: AbortSignal }): void {
  const t = shopT(app), req = app.settings["cms.cont.shop.address"].required;
  listen(app, signal)("shop:order-check", async ({ order, errors }: { order: Order; errors: Record<string, string> }) => {
    for (const kind of order.ship ? ["bill", "ship"] as const : ["bill"] as const) {
      for (const f of FIELDS) {
        if (await req[kind][f] === true && !value(order.party(kind), f)) return void (errors["has address"] = await t`The address is incomplete`);
      }
    }
  });
}

/** The countries to choose from: the current one first, the shop's own next, the rest by name. */
async function choices(node: Node, ctx: Ctx, order?: Order) {
  const first = [order?.country, await shopCountry(node.app)];
  const collator = new Intl.Collator(ctx.lang), ids = await countries(node.app);
  const names = new Map(ids.map((id) => [id, countryName.name(id, ctx.lang)])); // once, not per comparison
  return ids.sort((a, b) =>
    (first.indexOf(a) + 1 || 9) - (first.indexOf(b) + 1 || 9) || collator.compare(names.get(a)!, names.get(b)!));
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const app = node.app, t = shopT(app);
  const order = await cart(ctx, false); // showing the form makes no cart
  const where = order?.country || await shopCountry(app);
  const edit = node.settings.editable() !== false;
  const h = `h${Number(node.settings.heading() || 2)}`;
  const req = app.settings["cms.cont.shop.address"].required;
  const labels: Record<string, string> = {
    honorificPrefix: await t`Salutation`, organization: await t`Company`, givenName: await t`First name`, familyName: await t`Last name`,
    streetAddress: await t`Street`, postalCode: await t`Postcode`, addressLocality: await t`City`, addressCountry: await t`Country`,
    telephone: await t`Phone`, email: await t`Email`,
  };
  const ids = await choices(node, ctx, order);
  const salutations = [await t`Mr`, await t`Ms`];

  const fields = async (kind: "bill" | "ship", party: Party | undefined): Promise<HtmlString[]> => {
    const rows = [];
    for (const f of FIELDS) {
      const must = await req[kind][f] === true;
      const v = value(party, f) || (f === "addressCountry" && kind === "bill" ? where : "");
      const attrs = html`name="${f}" autocomplete="${(kind === "bill" ? "billing " : "shipping ") + AUTOCOMPLETE[f]}" ${must ? "required" : ""}`;
      const input = !edit ? (f === "addressCountry" && v ? countryName.name(v, ctx.lang) : v)
        : f === "honorificPrefix" ? html`<select ${attrs}><option>${salutations.map((s) => html`<option ${s === v ? "selected" : ""}>${s}`)}</select>`
        : f === "addressCountry" ? html`<select ${attrs}><option>${ids.map((id) => html`<option value="${id}" ${id === v ? "selected" : ""}>${countryName.name(id, ctx.lang)}`)}</select>`
        : html`<input ${f === "email" ? "type=email" : ""} ${attrs} value="${v}">`;
      rows.push(html`<label><span class=-label>${labels[f]}: ${edit && must ? "*" : ""}</span><span>${input}</span></label>`);
    }
    return rows;
  };
  const differs = !!order?.ship;
  const goods = !!order && await order.weight() > 0;
  return html.async`<div>
  <form>
    <div class=-bill>
      ${node.cms.text(node, "bill_header", { tag: h, initial: { de: "Rechnungsadresse", en: "Billing address", fr: "Adresse de facturation" } })}
      <div class=c1-fieldTable><div>${fields("bill", order?.party("bill"))}</div></div>
    </div>
    ${goods && (edit || differs) ? html.async`<div class=-ship>
      <${html.raw(h)}><label>
        ${edit ? html`<input type=checkbox name=ship_unlike_bill ${differs ? "checked" : ""} class=c1-fakable><i></i> &nbsp;` : ""}
        ${node.cms.text(node, "ship_header", { tag: "span", initial: { de: "Lieferadresse", en: "Shipping address", fr: "Adresse de livraison" } })}
      </label></${html.raw(h)}>
      <div class=-tableWrapper ${differs ? "" : "hidden"}>
        <div class=c1-fieldTable><div>${fields("ship", differs ? order?.party("ship") : undefined)}</div></div>
      </div>
    </div>` : ""}
  </form>
</div>`;
}

export const cms = { node: { access: 2, render, js: ["../cms.shop/pub/shop.js", "pub/main.js"], settingsSchema: nodeSettingsSchema } };
