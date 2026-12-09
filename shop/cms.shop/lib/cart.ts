import { unixTime } from "@qino/qino";

import { country, currencyFor, taxIncluded } from "./shop.ts";

import type { App, Ctx, Usr } from "@qino/qino";
import type { Order } from "./rows.ts";

/** A customer's cart starts from the address they keep (user.profile). Stored, so it also counts
 *  when the form is passed without a change. */
async function billFromUser(app: App, order: Order, usrId: number): Promise<void> {
  if (order.bill) return;
  const usr = await app.db.table("usr").get<Usr>(usrId), at = (column: string) => String(usr?.$get(column) ?? "");
  if (!usr || !at("street_address")) return; // user.profile's columns
  const str = (v: unknown) => String(v ?? "") || undefined;
  const organization = str(usr.organization), givenName = str(usr.given_name), familyName = str(usr.family_name);
  await order.setParty("bill", {
    name: organization || [givenName, familyName].filter(Boolean).join(" ") || undefined,
    givenName, familyName, organization, email: await usr.contact("email"),
    address: { streetAddress: at("street_address"), postalCode: at("postal_code"), addressLocality: at("address_locality"), addressCountry: at("address_country") },
  });
}

/** The visitor's cart, its id kept in the session (ctx.settings is writable by the visitor). Looked up
 *  once per request, as every cart widget asks. */
export async function cart(ctx: Ctx, create = true): Promise<Order | undefined> {
  const app = ctx.app, memo = ctx.state["cms.shop"] ??= {}, key = `${ctx.sess.id}:${ctx.userId}`;
  if (memo.key !== key) { memo.key = key; memo.cart = find(ctx); }
  let order: Order | undefined = await memo.cart;
  if (order && order.status !== "cart") order = await (memo.cart = find(ctx)); // placed meanwhile — that cart is spent

  if (!order) {
    if (!create) return;
    const where = await country(app);
    const time = unixTime();
    order = await app.db.table("shop_order").add<Order>({
      usr_id: ctx.userId || null,
      status: "cart",
      country: where,
      currency: (await currencyFor(app, where))?.$id ?? "",
      tax_included: await taxIncluded(app),
      lang: ctx.lang,
      created: time,
      changed: time,
    });
    memo.cart = order;
    await app.fire("shop:cart", { order: order!, ctx }); // a fresh cart: a module may know the country better
    if (ctx.userId) await billFromUser(app, order!, Number(ctx.userId));
  }
  const session = ctx.sess.data["cms.shop"];
  if (order!.$id !== String(session.cart() ?? "")) session.cart(order!.$id);
  if (order!.lang !== ctx.lang) order!.lang = ctx.lang;
  return order;
}

/** The stored cart, else an open one of the logged-in user (the same cart on the next device). The
 *  row outlives the request, so what was worked out from it is forgotten. */
async function find(ctx: Ctx): Promise<Order | undefined> {
  const table = ctx.app.db.table("shop_order"), stored = ctx.sess.data["cms.shop"].cart();
  let order = stored ? await table.get<Order>(stored) : undefined;
  if (order?.status !== "cart") order = undefined;
  if (!order && ctx.userId) {
    const id = await ctx.app.db.one`SELECT id FROM shop_order WHERE usr_id = ${ctx.userId} AND status = ${"cart"} ORDER BY id DESC LIMIT 1`;
    if (id) order = await table.get<Order>(id);
  }
  return order?.forget();
}

/** On login the guest cart becomes the user's; older open carts of the user are released. */
export async function adopt(app: App, e: { oldSession: Record<string, { cart?: unknown } | undefined>; usrId: number }): Promise<void> {
  const id = e.oldSession["cms.shop"]?.cart;
  if (!id) return;
  const order = await app.db.table("shop_order").get<Order>(id);
  if (!order || order.status !== "cart" || order.usr_id) return;
  if (!(await order.lines()).length) return;
  await app.db.exec`UPDATE shop_order SET usr_id = ${null} WHERE usr_id = ${e.usrId} AND status = ${"cart"}`;
  order.usr_id = e.usrId;
  await billFromUser(app, order, e.usrId);
  await order.reprice(); // group prices
}
