import { html, pwHash, unixTime } from "@qino/qino";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    requireApproval: { type: "boolean", default: true, description: "Create new accounts inactive until an admin approves them." },
    defaultGroup: { type: "string", default: "subscriber", description: "Group name to assign newly registered users to (if it exists)." },
    minPasswordLength: { type: "integer", default: 10, minimum: 8, maximum: 128, description: "Minimum password length." },
  },
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function render(node: Node, { ctx, vars = {} }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const { db } = node.app;
  const t = node.app.t.in("cms.cont.wp.register");
  if (ctx.user) return html.async`<div class=wp-register><p>${t`You are already signed in.`}</p></div>`;

  const minLen = Number(node.settings.minPasswordLength()) || 10;
  const requireApproval = node.settings.requireApproval() ?? true;
  let error = "";
  let done = false;

  if (vars.wp_register) {
    // Honeypot check
    if (String(vars.website ?? "").trim()) {
      done = true;
    } else {
      const email = String(vars.email ?? "").trim().toLowerCase();
      const username = String(vars.username ?? "").trim() || email;
      const password = String(vars.password ?? "");

      if (!EMAIL_RE.test(email)) error = "Please enter a valid email address.";
      else if (password.length < minLen) error = `Password must be at least ${minLen} characters.`;
      else {
        const [taken, emailTaken] = await Promise.all([
          db.one`SELECT 1 FROM usr WHERE LOWER(TRIM(username)) = ${username.toLowerCase()}`,
          db.one`SELECT 1 FROM usr_contact WHERE type = ${"email"} AND address = ${email}`,
        ]);
        if (taken || emailTaken) {
          error = "An account with this username or email already exists.";
        } else {
          const usrId = Number(await db.table("usr").insert({
            username,
            pw: await pwHash(password),
            active: !requireApproval,
            created: unixTime(),
          }));
          await db.table("usr_contact").insert({
            usr_id: usrId,
            type: "email",
            address: email,
            main: true,
            created: unixTime(),
          });
          const grpName = String(node.settings.defaultGroup() || "").trim();
          if (grpName) {
            const grpId = await db.one`SELECT id FROM grp WHERE name = ${grpName}`;
            if (grpId) await db.exec`INSERT INTO usr_grp (usr_id, grp_id) VALUES (${usrId}, ${Number(grpId)})`.catch(() => {});
          }
          done = true;
        }
      }
    }
  }

  if (done) {
    return html.async`<div class=wp-register><u2-alert open variant=success>${
      requireApproval ? t`Registration submitted. An administrator will review your account.` : t`Account created. You can now sign in.`
    }</u2-alert></div>`;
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

export const cms = { node: { access: 2, render, settingsSchema, css: ["pub/main.css"] } };
