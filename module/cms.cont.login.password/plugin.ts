import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import type { Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    redirect: { type: "integer", minimum: 1, description: "Page ID to redirect already-logged-in users to automatically." },
    saveLogin: { type: "boolean", default: true, description: "Shows the 'stay logged in' option in the login form." },
    "fix user": { type: "string", description: "Fixed user identifier for this form. When set, the e-mail field is not shown." },
    "no autofocus": { type: "boolean", description: "Prevents the e-mail field from being auto-focused on page load." },
  },
};

async function render(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString | string> {
  const app = node.app;
  const t = app.t;
  const edit = await node.edit();
  const cms = node.cms;
  const settings = node.settings;

  // Redirect if already logged in
  if (!edit && ctx.user) {
    const redirectId = Number(settings.redirect());
    if (redirectId) {
      const page = await cms.node(redirectId);
      if (page.exists()) {
        ctx.res.headers.set("Location", await page.url());
        ctx.res.status = 302;
        return "";
      }
    }
    return html.raw("");
  }
  u2.assets(ctx, ["class/table/table.css"]);
  const csrfToken = ctx.csrfToken;

  let errorHtml: HtmlString | string = "";
  if (ctx.loginError === "pending") {
    // no failure: the password was right and one more proof is owed; core loads the script that asks
    errorHtml = html`<div class=loginError role=status>${await t`One more step: confirm it is you.`}</div>`;
  } else if (ctx.loginError === "throttled") {
    const secs = ctx.loginRetryAfter ?? 0;
    const msg = secs < 60
      ? await t`Too many attempts. Please try again in ${secs} seconds.`
      : await t`Too many attempts. Please try again in ${Math.ceil(secs / 60)} minutes.`;
    errorHtml = html`<div class=loginError role=alert>${msg}</div>`;
  } else if (ctx.loginError) {
    const errorT = await node.text("login failed");
    if (!(await errorT.string())) await errorT.lang("en").set("Your login attempt failed");
    errorHtml = html`<div class=loginError role=alert>${html.raw(await node.showText("login failed"))}</div>`; // sanitized, like every text output
  }

  const showSaveLogin = settings.saveLogin();

  const fixUser = settings["fix user"]();
  const noAutofocus = settings["no autofocus"]();
  // the way out for who forgot it, where the site offers one
  const reset = await cms.nodeByModule("cms.cont.password_reset");
  const resetUrl = reset ? await reset.url() : "";

  return html.async`<div>
${errorHtml}
  <form method=post>
  <input type=hidden name=csrfToken value="${csrfToken}">
  ${fixUser ? html`<input name=email type=text value="${fixUser}" autocomplete=username readonly hidden>` : ""}
  <table class="u2-table -Flex -NoSideGaps">
    ${
      !fixUser
        ? html.async`<tr class=-email>
      <th><label for="${node.id}_email">${cms.text(node, "user", {
          tag: "span",
          initial: { en: "E-Mail:", de: "E-Mail:", fr: "E-mail :", it: "E-mail:" },
        })}</label>
      <td><input id="${node.id}_email" name=email type=text autocomplete=username autocapitalize=none required${
          noAutofocus ? "" : " autofocus"
        }>`
        : ""
    }
    <tr class=-pw>
      <th><label for="${node.id}_pw">${cms.text(node, "pw", {
      tag: "span",
      initial: { en: "Password:", de: "Passwort:", fr: "Mot de passe :", it: "Password:" },
    })}</label>
      <td><input id="${node.id}_pw" name=pw type=password autocomplete=current-password required>
    ${
      showSaveLogin
        ? html.async`<tr class=-save_login>
      <th><label for="${node.id}_save_login">
        ${cms.text(node, "saveLogin", {
          tag: "span",
          initial: { en: "Stay logged in:", de: "Angemeldet bleiben:", fr: "Rester connecté :", it: "Resta connesso:" },
        })}</label>
      <td><input id="${node.id}_save_login" name=save_login type=checkbox value=1>`
        : ""
    }
    <tr class=-login>
      <th>
      <td><button name=core_login>${t`Log in`}</button>
    ${resetUrl ? html.async`<tr class=-forgot>
      <th>
      <td><a href="${resetUrl}">${t`Forgot password?`}</a>` : ""}
  </table>
  </form>
</div>`;
}

export const cms = {
  node: {
    access: 2,
    render,
    settingsSchema,
  },
};
