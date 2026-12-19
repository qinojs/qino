import { contactKey, errMsg, getCtx, safeEqual, urlize } from "@qino/qino";
import { send } from "@qino/qino/messaging.email";
import { ask, isName } from "@qino/qino/sites";
import { check, issue, redeem } from "@qino/qino/ticket";

import type { App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export const NAME = "cms.cont.sites.signup";
export const PURPOSE = "sites.signup";
export const TICKET_PARAM = "sitesSignup_t";

type Wish = { title: string; name: string; email: string; lang: string };

/** Who may sign up. A site needs a confirmed address or an invitation, so with neither mail nor codes
 *  the form is closed. */
export async function terms(app: App) {
  const set = app.settings[NAME];
  const [codes, open, address] = await Promise.all([set.invites, set.open, app.settings["messaging.email"].address]);
  const invites = String(codes ?? "").split(/[\s,]+/).filter(Boolean);
  const confirm = !!address, invited = !(open && confirm);
  return { confirm, invited, invites, closed: invited && !invites.length };
}

/** Public. `name` looks for an address; `request` sends the link or, without mail, makes the site;
 *  `create` is the link's form. */
export default async function api(node: Node, vars: Record<string, unknown>): Promise<unknown> {
  const t = node.app.t.in(NAME);
  try {
    if (vars.name) return await address(node, vars.name as Record<string, unknown>);
    if (vars.request) return await request(node, vars.request as Record<string, unknown>);
    if (vars.create) return await create(node, vars.create as Record<string, unknown>);
  } catch (e) {
    console.error("[sites.signup]", errMsg(e));
    return no(await t`This is not possible at the moment. Please try again later.`);
  }
  return null;
}

const no = (message: string) => ({ ok: false, message });

/** An address made of the title, or what is wrong with a chosen one. */
async function address({ app }: Node, { title, chosen }: Record<string, unknown>) {
  if ((await terms(app)).closed) return null;
  const name = chosen == null ? await nameFor(app, String(title ?? "").slice(0, 80)) : String(chosen).trim().toLowerCase();
  return { name, message: await nameError(app, name) ?? "" };
}

async function request(node: Node, vars: Record<string, unknown>) {
  const app = node.app, ctx = getCtx();
  const t = app.t.in(NAME);
  const { confirm, invited, invites, closed } = await terms(app);
  if (closed) return no(await t`Sign-up is closed at the moment.`);
  // every form counts, so this also slows down who guesses codes
  if (!await allowed(app, `ip ${ctx.req.clientIp}`)) return no(await t`Too many attempts. Please try again in an hour.`);

  const str = (key: string) => String(vars[key] ?? "").replace(/\s+/g, " ").trim();
  if (invited && !invites.some((code) => safeEqual(code, str("invite")))) {
    app.fire("suspicious", { ctx, weight: 1, reason: "wrong invitation code" }).catch(() => {});
    return no(await t`This invitation code is not valid.`);
  }
  const title = str("title"), name = str("name").toLowerCase() || await nameFor(app, title.slice(0, 80));
  const wish: Wish = { title, name, email: contactKey("email", str("email")), lang: ctx.lang };
  if (!wish.title || wish.title.length > 80) return no(await t`Please enter a title of at most 80 characters.`);
  if (wish.email.length > 191 || !/^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/.test(wish.email)) return no(await t`Please enter a valid email address.`);
  const wrong = await nameError(app, wish.name);
  if (wrong) return no(wrong);
  if (!confirm) return make(app, wish);

  if (!await allowed(app, `to ${wish.email}`)) return no(await t`Too many attempts. Please try again in an hour.`);
  const url = new URL(await node.url(), await app.url());
  url.searchParams.set(TICKET_PARAM, await issue(app, PURPOSE, wish));
  // nothing the sender typed but the name: the mail may reach a stranger
  const site = new URL(String(await ask(app, "url", { name: wish.name }))).host; // no link: that is the other one
  const text = await t`Open this link to create the website ${site}:

${url.href}

It is valid for 24 hours. If you did not ask for it, ignore this mail.`;
  let error = "";
  const sent = await send(app, { email: wish.email }, { title: await t`Confirm your website`, text }, { onError: (e) => error = e });
  if (!sent) throw new Error(error || "mail not sent");
  return { ok: true, message: await t`We have sent you a link. Please also check your spam folder.` };
}

async function create(node: Node, vars: Record<string, unknown>) {
  const app = node.app;
  const t = app.t.in(NAME);
  const ticket = await check(app, String(vars.handle), PURPOSE);
  if (!ticket) return no(await t`This link is no longer valid. Please start again.`);
  const wish = ticket.data as Wish;
  // before the ticket is used up
  const wrong = await nameError(app, wish.name);
  if (wrong) return no(wrong);
  await redeem(app, String(vars.handle), PURPOSE);
  return make(app, wish);
}

async function make(app: App, wish: Wish) {
  await ask(app, "create", wish);
  return { ok: true, url: await ask(app, "enter", { name: wish.name }) };
}

/** A free name that resembles the title. */
async function nameFor(app: App, title: string) {
  const base = urlize(title).slice(0, 34).replace(/-$/, "");
  const first = isName(base) ? base : ["website", base].filter(Boolean).join("-");
  for (let i = 1; i < 10; i++) {
    const name = i > 1 ? `${first}-${i}` : first;
    if (!await nameError(app, name)) return name;
  }
  return `${first}-${crypto.getRandomValues(new Uint16Array(1))[0]}`;
}

/** Why the name can't be had, if so. */
async function nameError(app: App, name: string) {
  const t = app.t.in(NAME);
  const reserved = String(await app.settings[NAME].reserved ?? "").split(/[\s,]+/);
  switch (reserved.includes(name) ? "taken" : await ask(app, "check", { name })) {
    case "invalid": return await t`The address needs 3 to 40 characters: lower-case letters, digits and single hyphens.`;
    case "taken": return await t`This address is already taken.`;
    case "full": return await t`All places are taken at the moment.`;
  }
}

const recent = new WeakMap<App, Map<string, number[]>>();
/** Counts one more for the key, unless the hour is used up. */
async function allowed(app: App, key: string) {
  const max = Number(await app.settings[NAME].perHour);
  const now = Date.now(), since = now - 3600_000;
  const times = recent.getOrInsertComputed(app, () => new Map());
  for (const [k, list] of times) if (list.at(-1)! < since) times.delete(k);
  const list = (times.get(key) ?? []).filter((time) => time > since);
  if (list.length >= max) return false;
  times.set(key, [...list, now]);
  return true;
}
