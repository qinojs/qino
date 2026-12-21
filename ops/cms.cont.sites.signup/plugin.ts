import { html } from "@qino/qino";
import { ask } from "@qino/qino/sites";
import { check } from "@qino/qino/ticket";
import * as u2 from "@qino/qino/u2";

import api, { LOGIN, LOGIN_PARAM, NAME, PURPOSE, sitesOf, terms, TICKET_PARAM } from "./nodeApi.ts";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { TicketKind } from "@qino/qino/ticket";

export const settingsSchema = {
  properties: {
    invites: { type: "string", description: "Invitation codes, separated by commas. Each works for any number of sites." },
    open: { type: "boolean", description: "Anyone may sign up, without a code. Needs messaging.email: the address gets confirmed." },
    perHour: { type: "integer", minimum: 1, default: 5, description: "Forms per visitor in an hour." },
    perDay: { type: "integer", minimum: 1, default: 10, description: "Mails per address in a day." },
    reserved: {
      type: "string",
      default: "www mail smtp imap pop ftp ns1 ns2 dns api app admin administrator root login auth account support help info " +
        "status static cdn assets preview test demo blog shop pay payment billing abuse security postmaster webmaster " +
        "hostmaster autoconfig autodiscover",
      description: "Names nobody gets, such as ones that could pass for you.",
    },
  },
};

export const tickets: Record<string, TicketKind> = { [PURPOSE]: {}, [LOGIN]: { ttl: 600 } };

const addresses = new WeakMap<App, Promise<string>>();
/** What follows the name in a site's address; asked once. */
async function suffix(app: App) {
  const address = addresses.getOrInsertComputed(app, () => ask(app, "url").then(String));
  return (await address.catch((e) => { addresses.delete(app); throw e; })).split("*")[1].replace(/\/$/, "");
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  u2.assets(ctx, ["class/card/card.css", "class/table/table.css"]);
  return html.async`<div class=u2-card>${body(node, ctx)}</div>`;
}

async function body(node: Node, ctx: Ctx) {
  const app = node.app;
  const t = app.t.in(NAME);
  const id = `sitesSignup${node.id}`;

  const login = ctx.req.query[LOGIN_PARAM];
  if (login) return chooseSite(app, login);
  const handle = ctx.req.query[TICKET_PARAM];
  if (handle) {
    // opening the link only looks: mail scanners do that too
    const ticket = await check(app, handle, PURPOSE);
    if (!ticket) return html.async`<p>${t`This link is no longer valid. Please start again.`}</p>`;
    const { name } = ticket.data as { name: string };
    return html.async`<form method=post data-send=create>
      <input type=hidden name=handle value="${handle}">
      <p><strong>${name}${suffix(app)}</strong></p>
      <button>${t`Create website`}</button>
      <output class=-msg></output>
    </form>`;
  }

  const { confirm } = await terms(app);
  return html.async`${signupForm(node, ctx)}${confirm ? html.async`<details>
    <summary>${t`You have a website already? Ask for a login link`}</summary>
    <form method=post data-send=login>
      <table class="u2-table -Flex -NoSideGaps">
        <tr>
          <th><label for=${id}login>${t`Email`}</label>
          <td><input id=${id}login type=email name=email maxlength=191 autocomplete=email required>
        <tr><th><td><button>${t`Send link`}</button>
      </table>
      <output class=-msg></output>
      ${mailbox(app)}
    </form>
  </details>` : ""}`;
}

/** The way to the mail that was sent; main.js knows the mailbox. */
const mailbox = (app: App) => html.async`<p class=-mailbox hidden><a target=_blank rel=noopener data-label="${app.t.in(NAME)`Open ${"%"}`}"></a></p>`;

/** Behind the login link. Opening it only looks, too. */
async function chooseSite(app: App, handle: string) {
  const t = app.t.in(NAME), ticket = await check(app, handle, LOGIN);
  const sites = ticket ? await sitesOf(app, (ticket.data as { email: string }).email) : [];
  if (!sites.length) return html.async`<p>${t`This link is no longer valid. Please start again.`}</p>`;
  return html.async`<form method=post data-send=enter>
    <input type=hidden name=handle value="${handle}">
    ${sites.map(({ name, title }) => html.async`<p><strong>${title}</strong> <button name=name value="${name}">${t`Sign in`}</button></p>`)}
    <output class=-msg></output>
  </form>`;
}

async function signupForm(node: Node, ctx: Ctx) {
  const app = node.app, t = app.t.in(NAME);
  const id = `sitesSignup${node.id}`;
  const { invited, closed } = await terms(app);
  const rest = closed ? "" : await suffix(app).catch((e) => (console.error("[sites.signup]", e), ""));
  if (!rest) return html.async`<p>${t`Sign-up is closed at the moment.`}</p>`;
  const rules = await node.cms.text(node, "rules", {
    tag: "span",
    initial: {
      en: "By creating a website you accept the rules.", de: "Mit dem Erstellen akzeptieren Sie die Regeln.",
      fr: "En créant un site, vous acceptez les règles.", it: "Creando un sito accettate le regole.",
    },
  });
  // a code in the link is not judged here: this would tell right from wrong without counting
  const invite = ctx.req.query.invite;
  return html.async`<form method=post data-send=request>
    ${invite ? html`<input type=hidden name=invite value="${invite}">` : ""}
    <table class="u2-table -Flex -NoSideGaps">
      ${invited && !invite ? html.async`<tr>
        <th><label for=${id}invite>${t`Invitation code`}</label>
        <td><input id=${id}invite name=invite autocomplete=off required>` : ""}
      <tr>
        <th><label for=${id}title>${t`Title of the website`}</label>
        <td><input id=${id}title name=title maxlength=80 autocomplete=organization required>
      <tr>
        <th><label for=${id}name>${t`Address`}</label>
        <td class=-address>
          <output for=${id}title class=-name>…</output>
          <input id=${id}name name=name maxlength=40 autocapitalize=none spellcheck=false hidden>
          <span>${rest}</span>
          <button type=button data-choose>${t`Change`}</button>
          <output class=-wrong></output>
      <tr>
        <th><label for=${id}email>${t`Email`}</label>
        <td><input id=${id}email type=email name=email maxlength=191 autocomplete=email required>
      <tr><th><td><button>${t`Create website`}</button>
      <tr><th><td>${rules}
    </table>
    <output class=-msg></output>
    ${mailbox(app)}
  </form>`;
}

export const cms = { node: { access: 2, css: ["pub/main.css"], js: ["pub/main.js"], render, api } };
