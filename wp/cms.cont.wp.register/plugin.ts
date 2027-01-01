import { addContact, ApiError, contactOwner, html, pwHash, unixTime } from "@qino/qino";
import { cms as cmsOf } from "@qino/qino/cms";
import { send } from "@qino/qino/messaging.email";
import { issue, redeem } from "@qino/qino/ticket";

import type { App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { TicketKind } from "@qino/qino/ticket";

const settingsSchema = {
  properties: {
    requireApproval: { type: "boolean", default: true, description: "Create new accounts inactive until an admin approves them." },
    defaultGroup: { type: "string", default: "subscriber", description: "Group name to assign newly registered users to (if it exists)." },
    minPasswordLength: { type: "integer", default: 10, minimum: 8, maximum: 128, description: "Minimum password length." },
  },
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PURPOSE = "cms.cont.wp.register";
const PARAM = "wp_register_token";
const PER_HOUR = 3;

const byName = (app: App, username: string) => app.db.one`SELECT 1 FROM usr WHERE LOWER(TRIM(username)) = ${username.toLowerCase()}`;

/** The confirmed link creates the account, so an unproven address never gets one. */
export const tickets: Record<string, TicketKind> = {
  [PURPOSE]: {
    redeem: async (app, ticket) => {
      const { nodeId, username, pw, email } = ticket.data as { nodeId: number; username: string; pw: string; email: string };
      const { db } = app, node = await cmsOf(app).node(nodeId);
      if (node.vs.module !== PURPOSE || await byName(app, username)) throw new ApiError(409, "Registration unavailable");
      await db.transaction(async () => {
        const usrId = Number(await db.table("usr").insert({ username, pw, active: !(node.settings.requireApproval() ?? true) }));
        await addContact(db, usrId, "email", email);
        const grpName = String(node.settings.defaultGroup() || "").trim();
        const grpId = grpName && await db.one`SELECT id FROM grp WHERE name = ${grpName}`;
        if (grpId) await db.table("usr_grp").insert({ usr_id: usrId, grp_id: Number(grpId) });
      });
    },
  },
};

/** Mail the link, unless the address has an account or got enough of them. */
async function sendLink(node: Node, username: string, email: string, pw: string) {
  const { app } = node, t = app.t.in(PURPOSE);
  if (await contactOwner(app.db, "email", email) || await byName(app, username)) return;
  const sent = await app.db.one`SELECT COUNT(*) FROM ticket WHERE purpose = ${PURPOSE}
    AND data LIKE ${`%"email":${JSON.stringify(email)}%`} AND created > ${unixTime() - 3600}`;
  if (Number(sent) >= PER_HOUR) return;
  const url = new URL(await node.url(), await app.url());
  url.searchParams.set(PARAM, await issue(app, PURPOSE, { nodeId: node.id, username, pw, email }));
  await send(app, { email }, {
    title: await t`Confirm your registration`,
    text: await t`Open this link to confirm your registration: ${url.href}

The link is valid for 24 hours. If you did not register, ignore this email.`,
  });
}

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { app } = node, t = app.t.in(PURPOSE);
  const box = (body: unknown) => html.async`<div class=wp-register>${body}</div>`;
  const done = (text: unknown) => box(html.async`<u2-alert open variant=success>${text}</u2-alert>`);
  if (ctx.user) return box(html.async`<p>${t`You are already signed in.`}</p>`);

  const handle = ctx.req.query[PARAM];
  if (handle && vars.confirm) {
    const ok = await redeem(app, handle, PURPOSE).then(() => true, (e) => e instanceof ApiError ? false : Promise.reject(e));
    if (!ok) return box(html.async`<p>${t`This link is no longer valid.`}</p>`);
    return done(node.settings.requireApproval() ?? true
      ? t`Registration submitted. An administrator will review your account.`
      : t`Account created. You can now sign in.`);
  }
  // a button, as mail scanners open links
  if (handle) return box(html.async`<form method=post>${node.cms.formFields(node)}<button name=confirm value=1>${t`Confirm registration`}</button></form>`);
  if (!await app.settings["messaging.email"].address) return box(html.async`<p>${t`Registration is currently unavailable.`}</p>`);

  const minLen = Number(node.settings.minPasswordLength()) || 10;
  let error = "";

  if (vars.wp_register) {
    const bot = !!String(vars.website ?? "").trim(); // honeypot
    app.fire("suspicious", { ctx, weight: bot ? 15 : 1, reason: bot ? "registration honeypot filled" : "registration requested" }).catch(() => {});
    const email = String(vars.email ?? "").trim().toLowerCase();
    const name = String(vars.username ?? "").trim();
    const username = !name || name.includes("@") ? email : name; // whether an address has an account is never told
    const password = String(vars.password ?? "");

    if (!EMAIL_RE.test(email)) error = await t`Please enter a valid email address.`;
    else if (password.length < minLen) error = await t`Password must be at least ${minLen} characters.`;
    else if (username !== email && await byName(app, username)) error = await t`This username is taken.`;
    else {
      // not awaited: the answer must take the same time whether or not the address has an account
      if (!bot) pwHash(password).then((pw) => sendLink(node, username, email, pw)).catch((e) => console.error("[wp.register]", e));
      return done(t`If this address has no account yet, a confirmation link is on its way.`);
    }
  }

  return html.async`<div class="wp-register u2-width">
    <form method=post class=-card>${node.cms.formFields(node)}
      <h2>${t`Create an Account`}</h2>
      ${error ? html`<u2-alert open variant=warning>${error}</u2-alert>` : ""}
      <div style="display:none"><label>Website <input name=website tabindex=-1 autocomplete=off></label></div>
      <label>${t`Username`} <input name=username required autocomplete=username placeholder="jane.doe"></label>
      <label>${t`Email`} <input type=email name=email required autocomplete=email placeholder="jane@example.com"></label>
      <label>${t`Password`} <input type=password name=password required minlength="${minLen}" autocomplete=new-password placeholder="Min. ${minLen} characters"></label>
      <div><button name=wp_register value=1>${t`Register`}</button></div>
    </form>
  </div>`;
}

// The settings decide which group a stranger joins: nothing for editors.
export const cms = { node: { access: 1, render, settingsSchema, css: ["pub/main.css"] } };
