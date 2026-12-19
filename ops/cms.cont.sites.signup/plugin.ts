import { html } from "@qino/qino";
import { ask } from "@qino/qino/sites";
import { check } from "@qino/qino/ticket";
import * as u2 from "@qino/qino/u2";

import api, { MIN_PW, NAME, PURPOSE, terms, TICKET_PARAM } from "./nodeApi.ts";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { TicketKind } from "@qino/qino/ticket";

export const settingsSchema = {
  properties: {
    invites: { type: "string", description: "Invitation codes, separated by commas. Each works for any number of sites." },
    open: { type: "boolean", description: "Anyone may sign up, without a code. Needs messaging.email: the address gets confirmed." },
    perHour: { type: "integer", minimum: 1, default: 5, description: "Forms per visitor, and mails per address, in an hour." },
    reserved: {
      type: "string",
      default: "www mail smtp imap pop ftp ns1 ns2 dns api app admin administrator root login auth account support help info " +
        "status static cdn assets preview test demo blog shop pay payment billing abuse security postmaster webmaster " +
        "hostmaster autoconfig autodiscover",
      description: "Names nobody gets, such as ones that could pass for you.",
    },
  },
};

export const tickets: Record<string, TicketKind> = { [PURPOSE]: {} };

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
  const password = () => html.async`<tr>
        <th><label for=${id}pw>${t`Password`}</label>
        <td><input id=${id}pw type=password name=pw autocomplete=new-password minlength=${MIN_PW} maxlength=200 required>`;

  const handle = ctx.req.query[TICKET_PARAM];
  if (handle) {
    // opening the link only looks: mail scanners do that too
    const ticket = await check(app, handle, PURPOSE);
    if (!ticket) return html.async`<p>${t`This link is no longer valid. Please start again.`}</p>`;
    const { name, email } = ticket.data as { name: string; email: string };
    return html.async`<form data-create>
      <input type=hidden name=handle value="${handle}">
      <input type=hidden autocomplete=username value="${email}">
      <p><strong>${name}${suffix(app)}</strong></p>
      <table class="u2-table -Flex -NoSideGaps">
        ${password()}
        <tr><th><td><button>${t`Create website`}</button>
      </table>
      <output class=-msg></output>
    </form>`;
  }

  const { confirm, invited, closed } = await terms(app);
  const rest = closed ? "" : await suffix(app).catch((e) => (console.error("[sites.signup]", e), ""));
  if (!rest) return html.async`<p>${t`Sign-up is closed at the moment.`}</p>`;
  const rules = await node.cms.text(node, "rules", {
    tag: "span",
    initial: { en: "I follow the rules.", de: "Ich halte mich an die Regeln.", fr: "Je respecte les règles.", it: "Rispetto le regole." },
  });
  return html.async`<form data-request>
    <table class="u2-table -Flex -NoSideGaps">
      ${invited ? html.async`<tr>
        <th><label for=${id}invite>${t`Invitation code`}</label>
        <td><input id=${id}invite name=invite autocomplete=off required>` : ""}
      <tr>
        <th><label for=${id}title>${t`Title of the website`}</label>
        <td><input id=${id}title name=title maxlength=80 autocomplete=organization required>
      <tr>
        <th><label for=${id}name>${t`Address`}</label>
        <td class=-address><input id=${id}name name=name minlength=3 maxlength=40 autocapitalize=none spellcheck=false required><span>${rest}</span>
      <tr>
        <th><label for=${id}email>${t`E-Mail`}</label>
        <td><input id=${id}email type=email name=email maxlength=191 autocomplete=email required>
      ${confirm ? "" : password()}
      <tr>
        <th>
        <td><label><input type=checkbox name=rules value=1 required> ${rules}</label>
      <tr><th><td><button>${t`Create website`}</button>
    </table>
    <output class=-msg></output>
  </form>`;
}

export const cms = { node: { access: 2, css: ["pub/main.css"], js: ["pub/main.js"], render, api } };
