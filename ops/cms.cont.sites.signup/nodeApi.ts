import { contactKey, errMsg, getCtx, safeEqual, urlize } from "@qino/qino";
import { send } from "@qino/qino/messaging.email";
import { ask, isName } from "@qino/qino/sites";
import { check, issue, redeem } from "@qino/qino/ticket";

import type { App } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Site } from "@qino/qino/sites";

export const NAME = "cms.cont.sites.signup";
export const PURPOSE = "sites.signup";
export const TICKET_PARAM = "sitesSignup_t";
export const LOGIN = "sites.login";
export const LOGIN_PARAM = "sitesLogin_t";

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

/** Public. `name` looks for an address; `request` makes the site or, without an invitation, sends a link;
 *  `create` is that link's form. `login` sends an owner a link, `enter` is its form. */
export default async function api(node: Node, vars: Record<string, unknown>): Promise<unknown> {
  const t = node.app.t.in(NAME);
  try {
    if (vars.name) return await address(node, vars.name as Record<string, unknown>);
    if (vars.request) return await request(node, vars.request as Record<string, unknown>);
    if (vars.create) return await create(node, vars.create as Record<string, unknown>);
    if (vars.login) return await login(node, vars.login as Record<string, unknown>);
    if (vars.enter) return await enter(node, vars.enter as Record<string, unknown>);
  } catch (e) {
    console.error("[sites.signup]", errMsg(e));
    return no(await t`This is not possible at the moment. Please try again later.`);
  }
  return null;
}

const no = (message: string) => ({ ok: false, message });
/** The address as it is compared, "" if it is none. */
const emailKey = (s: string) =>
  s.length <= 191 && /^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/.test(s.trim()) ? contactKey("email", s.trim()) : "";

/** This form's page, with a ticket for it. */
async function pageUrl(node: Node, param?: string, handle?: string) {
  const url = new URL(await node.url(), await node.app.url());
  if (param && handle) url.searchParams.set(param, handle);
  return url.href;
}

/** Nothing the sender typed but the name: the mail may reach a stranger. */
async function mail(app: App, email: string, title: string, text: string) {
  let error = "";
  const sent = await send(app, { email }, { title, text }, { onError: (e) => error = e });
  if (!sent) throw new Error(error || "mail not sent");
}

/** An address made of the title, or what is wrong with a chosen one. */
async function address({ app }: Node, { title, chosen }: Record<string, unknown>) {
  if ((await terms(app)).closed) return null;
  const name = chosen == null ? await nameFor(app, String(title ?? "").slice(0, 80)) : String(chosen).trim().toLowerCase();
  return { name, message: await nameError(app, name) ?? "" };
}

async function request(node: Node, vars: Record<string, unknown>) {
  const app = node.app, ctx = getCtx();
  const t = app.t.in(NAME);
  const { invited, invites, closed } = await terms(app);
  if (closed) return no(await t`Sign-up is closed at the moment.`);
  // every form counts, so this also slows down who guesses codes
  if (!await allowed(app, `ip ${ctx.req.clientIp}`)) return no(await t`Too many attempts. Please try again in an hour.`);

  const str = (key: string) => String(vars[key] ?? "").replace(/\s+/g, " ").trim();
  const guest = invites.some((code) => safeEqual(code, str("invite")));
  if (invited && !guest) {
    app.fire("suspicious", { ctx, weight: 1, reason: "wrong invitation code" }).catch(() => {});
    return no(await t`This invitation code is not valid.`);
  }
  const title = str("title"), name = str("name").toLowerCase() || await nameFor(app, title.slice(0, 80));
  const wish: Wish = { title, name, email: emailKey(str("email")), lang: ctx.lang };
  if (!wish.title || wish.title.length > 80) return no(await t`Please enter a title of at most 80 characters.`);
  if (!wish.email) return no(await t`Please enter a valid email address.`);
  const wrong = await nameError(app, wish.name);
  if (wrong) return no(wrong);
  if (guest) return make(node, wish);

  if (!await allowed(app, `to ${wish.email}`, "perDay")) return no(await t`Too many mails to this address. Please try again tomorrow.`);
  const url = await pageUrl(node, TICKET_PARAM, await issue(app, PURPOSE, wish));
  const site = new URL(String(await ask(app, "url", { name: wish.name }))).host; // no link: that is the other one
  await mail(app, wish.email, await t`Confirm your website`, await t`Open this link to create the website ${site}:

${url}

It is valid for 24 hours. If you did not ask for it, ignore this mail.`);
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
  return make(node, wish);
}

async function make(node: Node, wish: Wish) {
  const { app } = node;
  const { url } = await ask(app, "create", wish) as { url: string };
  welcome(node, wish.email, url).catch((e) => console.error("[sites.signup]", errMsg(e))); // the visitor need not wait for it
  return { ok: true, url: await ask(app, "enter", { name: wish.name }) };
}

async function welcome(node: Node, email: string, url: string) {
  const { app } = node, t = app.t.in(NAME);
  if (!(await terms(app)).confirm || !await allowed(app, `to ${email}`, "perDay")) return;
  await mail(app, email, await t`Your website is ready`, await t`Your website ${new URL(url).host} is ready:

${url}

To sign in without a password, ask for a link here:

${await pageUrl(node)}

If you did not create it, ignore this mail.`);
}

/** The sites somebody may enter: an address can own several. */
export async function sitesOf(app: App, email: string): Promise<Site[]> {
  return (await ask(app, "list") as Site[]).filter((site) => site.email === email && !site.locked);
}

async function login(node: Node, vars: Record<string, unknown>) {
  const app = node.app, t = app.t.in(NAME);
  const email = emailKey(String(vars.email ?? ""));
  if (!(await terms(app)).confirm) return null;
  if (!await allowed(app, `ip ${getCtx().req.clientIp}`)) return no(await t`Too many attempts. Please try again in an hour.`);
  if (!email) return no(await t`Please enter a valid email address.`);
  if (!await allowed(app, `to ${email}`, "perDay")) return no(await t`Too many mails to this address. Please try again tomorrow.`);
  // in the background: neither the answer nor its time tells whether the address owns a site
  sendLogin(node, email).catch((e) => console.error("[sites.signup]", errMsg(e)));
  return { ok: true, message: await t`If a website belongs to this address, we have sent you a link. Please also check your spam folder.` };
}

async function sendLogin(node: Node, email: string) {
  const { app } = node, t = app.t.in(NAME);
  if (!(await sitesOf(app, email)).length) return;
  await mail(app, email, await t`Sign in to your website`, await t`Open this link to sign in to your website:

${await pageUrl(node, LOGIN_PARAM, await issue(app, LOGIN, { email }))}

It is valid for 10 minutes. If you did not ask for it, ignore this mail.`);
}

async function enter({ app }: Node, vars: Record<string, unknown>) {
  const t = app.t.in(NAME), handle = String(vars.handle);
  const ticket = await check(app, handle, LOGIN);
  const site = ticket && (await sitesOf(app, (ticket.data as { email: string }).email)).find(({ name }) => name === vars.name);
  if (!site) return no(await t`This link is no longer valid. Please start again.`);
  await redeem(app, handle, LOGIN);
  return { ok: true, url: await ask(app, "enter", { name: site.name }) };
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

const HOUR = 3600_000, SPAN = { perHour: HOUR, perDay: 24 * HOUR };
const recent = new WeakMap<App, Map<string, number[]>>(); // when each count ends
/** Counts one more for the key, unless the hour or day is used up. */
async function allowed(app: App, key: string, per: keyof typeof SPAN = "perHour") {
  const max = Number(await app.settings[NAME][per]);
  const now = Date.now();
  const times = recent.getOrInsertComputed(app, () => new Map());
  for (const [k, list] of times) if (list.at(-1)! < now) times.delete(k);
  const list = (times.get(key) ?? []).filter((end) => end > now);
  if (list.length >= max) return false;
  times.set(key, [...list, now + SPAN[per]]);
  return true;
}
