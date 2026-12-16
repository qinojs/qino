import { html, sql, sqlSearch } from "@qino/qino";
import { cms as cmsOf, hasOwnUrl, thumb, WRITE } from "@qino/qino/cms";
import { backend, renderAccess } from "@qino/qino/cms.backend";
import { input, renderRows, saveRows } from "@qino/qino/cms.backend.shop";
import { mainCurrency, productUrl, shopT } from "@qino/qino/cms.shop";

import manifest from "./manifest.json" with { type: "json" };

import type { App, Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Column, Rows } from "@qino/qino/cms.backend.shop";
import type { Product, Variant } from "@qino/qino/cms.shop";

const { name } = manifest;
const PER_PAGE = 100;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Products", de: "Produkte" });
}
export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

/** Its main image, or the first attached image as in shp3; an offline product's would be refused. */
async function thumbnail(node: Node) {
  if (!await node.isReadable()) return "";
  return thumb(await node.cms.image(node, { orFirst: true }));
}

/** The page that lists it: its own, in a category; else the one above its own page. */
async function categoryOf(node: Node): Promise<Node | undefined> {
  const page = await node.page();
  return await hasOwnUrl(node) ? page : page.parent();
}

/** What the list changes directly. */
function listColumns(app: App, main: string): Column[] {
  const t = shopT(app);
  return [
    { name: "price", label: t`Price`, type: "money", currency: () => main },
    ...(app.modules.get("cms.shop.stock") ? [{ name: "stock", label: t`In stock`, type: "number" } as Column] : []),
  ];
}

/** A product is changed only by who may edit its node. */
async function editable(app: App, id: number): Promise<boolean> {
  if (!await app.db.one`SELECT id FROM shop_product WHERE id = ${id}`) return false;
  return await (await cmsOf(app).node(id)).access() >= WRITE;
}

/** Shown, not to be changed: inputs disabled, no rows added or removed. */
const readonly = (spec: Rows): Rows => ({ ...spec, fixed: true, columns: spec.columns.map((c) => ({ ...c, locked: () => true })) });

/** Where a new product can go: the contents that give their children addresses, and the user may edit. */
async function creatable(app: App): Promise<Node[]> {
  const modules = app.modules.linked().filter((m) => m.plugin.cms?.node?.childUrls).map((m) => m.name);
  if (!modules.length) return [];
  const ids = await app.db.col`SELECT id FROM page WHERE type = ${"c"} AND ${sql.in("module", modules)}`;
  const nodes = await Promise.all(ids.map((id) => cmsOf(app).node(Number(id))));
  const usable = await Promise.all(nodes.map(async (n) => await n.isOnline() && await n.access() >= WRITE));
  return nodes.filter((_, i) => usable[i]);
}

async function list(node: Node, url: URL): Promise<HtmlString> {
  const app = node.app, t = shopT(app), lang = app.languages.def;
  const self = await (await node.page()).url();
  const q = (key: string) => url.searchParams.get(key) ?? "";
  const main = await mainCurrency(app), page = Math.max(1, Number(q("page")) || 1);
  // every product's category: for the filter, and only here
  const all = await app.db.col`SELECT id FROM shop_product`;
  const categories = new Map(await Promise.all(all.map(async (id) => [Number(id), await categoryOf(await cmsOf(app).node(Number(id)))] as const)));
  const named = new Map<number, Node>();
  for (const c of categories.values()) if (c && !named.has(c.id) && await c.isOnline()) named.set(c.id, c);
  const inCategory = [...categories].filter(([, c]) => c?.id === Number(q("category"))).map(([id]) => id);
  const search = sqlSearch(q("search"), ["sku", "gtin", "brand"], { exact: ["id"] });
  const title = sqlSearch(q("search"), ["tl.text"]).where; // a product's name is its page's title, not every text on it
  const where = [
    q("search") ? sql`(${search.where} OR id IN (SELECT p.id FROM page p JOIN text_lang tl ON tl.text_id = p.title_id WHERE ${title}))` : null,
    q("category") ? sql.in("id", inCategory) : null,
  ].filter((w) => w != null);
  const filter = where.length ? sql`WHERE ${sql.join(where, " AND ")}` : sql``;
  const [rows, count] = await Promise.all([
    app.db.table("shop_product").all<Product>`${filter} ORDER BY id DESC LIMIT ${PER_PAGE} OFFSET ${(page - 1) * PER_PAGE}`,
    app.db.one<number>`SELECT COUNT(*) FROM shop_product ${filter}`,
  ]);
  const pages = Math.ceil(Number(count) / PER_PAGE);
  const link = (params: Record<string, unknown>) => backend.toUrl(url.pathname + url.search, { search: q("search"), category: q("category"), ...params });
  const columns = await Promise.all(listColumns(app, main?.$id ?? "").map(async (c) => ({ ...c, label: await c.label })));
  const options = await Promise.all([...named.values()].map(async (c) => [String(c.id), String(await c.title(lang) || c.id)] as const));
  options.sort((a, b) => a[1].localeCompare(b[1]));
  const targets = await creatable(app);
  return html.async`<div class=u2-card data-rows=shop_product data-vars="${JSON.stringify({ list: true })}">
  <div class=-head>${t`Products`}</div>
  <form method=get action="${self}">${backend.toFields(self)}
    <input type=search name=search value="${q("search")}" placeholder="${t`Title, number`}">
    <select name=category aria-label="${t`Category`}"><option value="">${options.map(([id, name]) => html`<option value="${id}" ${id === q("category") ? "selected" : ""}>${name}`)}</select>
    <button>${t`Filter`}</button>
  </form>
  ${targets.length ? html.async`<form data-create>
    <select name=category aria-label="${t`Category`}" required>${targets.map(async (c) => html.async`<option value="${c.id}">${(await c.page()).title(lang)}`)}</select>
    <input name=title required placeholder="${t`Title`}">
    <button>${t`Add`}</button>
  </form>` : ""}
  <table class=u2-table>
    <thead><tr>
      <th>
      <th>${t`Article`}
      <th>${t`Category`}
      <th>${t`Article number`}
      ${columns.map((c) => html`<th>${c.label}`)}
    <tbody>${rows.map(async (p) => {
      const product = await p.node(), mine = await product.access() >= WRITE;
      return html.async`<tr data-id="${p.$id}">
      <td>${thumbnail(product)}
      <td><a href="${link({ id: p.$id })}">${p.title(lang)}</a>${await product.isOnline() ? "" : html.async` <small>${t`Offline`}</small>`}
      <td>${categories.get(Number(p.$id))?.showTitle()}
      <td>${p.sku}
      ${columns.map((c) => html`<td>${input(mine ? c : { ...c, locked: () => true }, { [c.name!]: p.$get(c.name!) })}`)}`;
    })}
  </table>
  ${pages > 1 ? html.async`<u2-pagination total="${pages}" current="${page}" href="${link({ page: "{page}" })}">
    ${page > 1 ? html.async`<a href="${link({ page: page - 1 })}" rel=prev>${t`Back`}</a>` : ""}
    ${page < pages ? html.async`<a href="${link({ page: page + 1 })}" rel=next>${t`Next`}</a>` : ""}
  </u2-pagination>` : ""}
</div>`;
}

/** The tables of a product: its own, then what the installed shop modules keep per product. */
async function tables(app: App, id: number): Promise<Rows[]> {
  const t = shopT(app), has = (module: string) => !!app.modules.get(module);
  const main = (await mainCurrency(app))?.$id ?? "", inMain = () => main;
  const vars = { id };
  const stock: Column[] = has("cms.shop.stock") ? [{ name: "stock", label: t`In stock`, type: "number" }] : [];
  const fields = await app.db.table("shop_product").init();
  // yes-or-no marks a site declares itself (prop_bestseller)
  const marks: Column[] = [...fields.keys()].filter((f) => f.startsWith("prop_")).map((f) => ({ name: f, label: f.slice(5).replaceAll("_", " "), type: "checkbox" }));
  const measures: Column[] = [
    { name: "weight", label: t`Grams`, type: "number" },
    { name: "length", label: t`Length mm`, type: "number" },
    { name: "width", label: t`Width mm`, type: "number" },
    { name: "height", label: t`Height mm`, type: "number" },
    { name: "sku", label: t`Article number` },
    { name: "gtin", label: "GTIN" },
    ...stock,
  ];
  const specs: Rows[] = [{
    table: "shop_product", title: t`Product`, where: { id }, fixed: true, single: true, vars,
    columns: [
      { name: "price", label: t`Price`, type: "money", currency: inMain }, ...measures, { name: "brand", label: t`Brand` }, ...marks,
      ...(has("cms.shop.rent") ? [{ name: "rent_interval", label: t`Rented by` }, { name: "rent_capacity", label: t`At once`, type: "number" }] as Column[] : []),
    ],
  }, {
    table: "shop_variant", title: t`Variants`, where: { product_id: id }, order: ["sort", "id"], vars,
    columns: [
      // its name is a text of the product's page, written there
      { label: t`Title`, show: async (row) => (await app.db.table("shop_variant").get<Variant>(row.id))?.title() },
      { name: "sort", label: t`Position`, type: "number" }, { name: "price", label: t`Price`, type: "money", currency: inMain }, ...measures,
    ],
  }, {
    table: "shop_product_tax", title: t`VAT of its own`, where: { product_id: id }, order: ["country"], vars,
    columns: [{ name: "country", label: t`Country` }, { name: "rate", label: t`VAT %`, type: "number" }],
  }];
  if (has("cms.shop.price.currency")) {
    const variants = await app.db.col<number>`SELECT id FROM shop_variant WHERE product_id = ${id} ORDER BY sort, id`;
    specs.push({
      table: "shop_price", title: t`Prices per currency`, where: { product_id: id }, order: ["variant_id", "currency"], vars,
      columns: [
        { name: "variant_id", label: t`Variant`, type: "select", options: [["0", ""], ...variants.map((v) => [String(v), String(v)] as [string, string])] },
        { name: "currency", label: t`Currency` },
        { name: "price", label: t`Price`, type: "money", currency: (row) => String(row.currency ?? "") },
      ],
    });
  }
  if (has("cms.shop.options")) {
    specs.push({
      table: "shop_option", title: t`Options`, where: { product_id: id }, order: ["sort", "name"], vars,
      columns: [{ name: "name", label: t`Name` }, { name: "sort", label: t`Position`, type: "number" }],
    }, {
      table: "shop_option_value", title: t`Option values`, where: { product_id: id }, order: ["name", "sort"], vars,
      columns: [
        { name: "name", label: t`Option` }, { name: "value", label: t`Value` }, { name: "price", label: t`Price`, type: "money", currency: inMain },
        { name: "per_line", label: t`Per line`, type: "checkbox" }, { name: "sort", label: t`Position`, type: "number" },
      ],
    });
  }
  if (has("cms.shop.price.discount")) {
    specs.push({
      table: "shop_discount", title: t`Discounts`, where: { node_id: id }, order: ["min_quantity"], vars,
      columns: [
        { name: "min_quantity", label: t`From quantity`, type: "number" }, { name: "per_line", label: t`Per line`, type: "checkbox" },
        { name: "factor", label: t`Factor`, type: "number" }, { name: "title", label: t`Title` },
      ],
    });
  }
  if (has("cms.shop.rent")) {
    specs.push({
      table: "shop_rent_price", title: t`Rental prices`, where: { product_id: id }, order: ["id"], vars,
      columns: [{ name: "selector", label: t`When` }, { name: "multiplier", label: t`Factor`, type: "number" }],
    });
  }
  if (has("cms.shop.shipping.product")) {
    specs.push({
      table: "shop_shipping_product", title: t`Shipping by quantity`, where: { product_id: id }, order: ["min_quantity"], vars,
      columns: [{ name: "min_quantity", label: t`From quantity`, type: "number" }, { name: "price", label: t`Price`, type: "money", currency: inMain }],
    });
  }
  if (has("cms.shop.countries")) {
    specs.push({ table: "shop_product_country", title: t`Sold in`, where: { product_id: id }, order: ["country"], vars, columns: [{ name: "country", label: t`Country` }] });
  }
  return specs;
}

async function detail(node: Node, id: number): Promise<HtmlString> {
  const app = node.app, t = shopT(app);
  const product = await app.db.table("shop_product").get<Product>(id);
  if (!product) return html.async`<div class=u2-card><div>${t`Not found.`}</div></div>`;
  const mine = await (await product.node()).access() >= WRITE;
  return html.async`<div class=u2-flex>
  <div class=u2-card>
    <div class=-head>${product.title(app.languages.def)}</div>
    <div><a href="${productUrl(product)}" target=_blank>${t`Open the page`}</a></div>
  </div>
  ${product.node().then(async (target) => renderAccess(target, await node.access() >= 2))}
  ${(await tables(app, id)).map((spec) => renderRows(node, mine ? spec : readonly(spec)))}
</div>`;
}

function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }): Promise<HtmlString> {
  const url = ctx.req.url.toURL();
  const id = backend.id(url, vars);
  return id ? detail(node, id) : list(node, url);
}

/** A new product, in a category, of the kind that lives there. */
async function create(app: App, category: number, title: string) {
  const parent = await cmsOf(app).node(category);
  if (!title.trim() || !parent.module?.plugin.cms?.node?.childUrls || await parent.access() < WRITE) return { ok: false };
  const kind = await app.db.one<string>`SELECT p.module FROM page p JOIN shop_product s ON s.id = p.id WHERE p.basis = ${category} LIMIT 1`;
  const child = await parent.createCont({ module: kind ?? "cms.cont.shop.product", visible: true });
  await app.db.table("shop_product").ensure({ id: child.id });
  await child.title(app.languages.def, title.trim());
  return { ok: true, id: child.id };
}

/** A product is edited here. */
export async function backendEdit(node: Node) {
  if (await node.db.one`SELECT id FROM shop_product WHERE id = ${node.id}`) return shopT(node.app)`Edit product in the backend`;
}

/** Whoever may open this page may use it; a product changes only with the right to edit its node. */
async function api(node: Node, vars: Record<string, unknown>): Promise<unknown> {
  const app = node.app;
  if (vars.create) {
    const { category, title } = vars.create as Record<string, unknown>;
    return create(app, Number(category), String(title ?? ""));
  }
  if (vars.list) {
    if (!await editable(app, Number(vars.row))) return { ok: false };
    const main = (await mainCurrency(app))?.$id ?? "";
    return saveRows(node, [{ table: "shop_product", title: "", fixed: true, columns: listColumns(app, main) }], vars);
  }
  if (!await editable(app, Number(vars.id))) return { ok: false };
  return saveRows(node, await tables(app, Number(vars.id)), vars);
}

export const cms = { node: { access: 1, render, api, js: ["../cms.backend.shop/pub/rows.js", "pub/main.js"] } };
