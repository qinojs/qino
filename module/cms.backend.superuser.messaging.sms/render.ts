import { html, typeContacts } from "@qino/qino";
import * as u2 from "@qino/qino/u2";
import { pendingContacts } from "@qino/qino/messaging";

import type { HtmlString, Row } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export function render(node: Node): Promise<HtmlString> {
  return html.async`<div class=u2-flex>
  <div class=u2-card cms-part=provider>${provider(node)}</div>
  <div class=u2-card cms-part=send>${send(node)}</div>
  <div class=u2-card cms-part=phones>${phones(node)}</div>
</div>`;
}

export async function provider(node: Node): Promise<HtmlString> {
  const t = node.app.t;
  const root = node.app.settings["messaging.sms"].provider;
  const type = String(await root.type ?? "");
  const twilio = root.twilio;
  const http = root.http;
  const secret = async (name: string) => await twilio[name] ? "••••••" : "";
  const apiKeySecret = await secret("apiKeySecret"), authToken = await secret("authToken");
  const httpToken = !!await http.token;

  return html.async`<div class=-head>${t`Provider`}</div>
  <form class="-body u2-stack">
    <u2-fields>
      ${t`Type`} <select name=type data-provider-type required>
        <option value="">${t`Choose…`}</option>
        <option value=twilio${type === "twilio" ? " selected" : ""}>Twilio</option>
        <option value=http${type === "http" ? " selected" : ""}>HTTP JSON</option>
      </select>
    </u2-fields>
    <u2-fields data-provider-fields=twilio${type === "twilio" ? "" : " hidden"}>
      ${t`Account SID`} <input name=accountSid value="${twilio.accountSid}">
      ${t`API key SID`} <input name=apiKeySid value="${twilio.apiKeySid}">
      ${t`API key secret`} <input type=password name=apiKeySecret autocomplete=off
        placeholder="${apiKeySecret}">
      ${t`Auth token`} <input type=password name=authToken autocomplete=off
        placeholder="${authToken}">
      ${t`From`} <input name=twilioFrom value="${twilio.from}">
      ${t`Messaging Service SID`} <input name=messagingServiceSid value="${twilio.messagingServiceSid}">
    </u2-fields>
    <u2-fields data-provider-fields=http${type === "http" ? "" : " hidden"}>
      ${t`URL`} <input type=url name=url value="${http.url}">
      ${t`Bearer token`} <input type=password name=httpToken autocomplete=off
        placeholder="${httpToken ? "••••••" : ""}">
      ${t`From`} <input name=httpFrom value="${http.from}">
    </u2-fields>
    <div><button data-provider-save>${t`Save`}</button></div>
  </form>`;
}

/** Only groups and users with a preferred verified phone are offered. */
export async function send(node: Node): Promise<HtmlString> {
  const t = node.app.t;
  const db = node.app.db;
  const [groupRows, userRows] = await Promise.all([
    db.query`
      SELECT g.id, g.name, COUNT(DISTINCT c.usr_id) AS phones
      FROM usr_contact c
      JOIN usr_grp ug ON ug.usr_id = c.usr_id
      JOIN grp g ON g.id = ug.grp_id
      WHERE c.type = ${"phone"}
      GROUP BY g.id, g.name ORDER BY g.name`,
    db.query`
      SELECT c.usr_id, u.username, COUNT(*) AS phones
      FROM usr_contact c LEFT JOIN usr u ON u.id = c.usr_id
      WHERE c.type = ${"phone"}
      GROUP BY c.usr_id, u.username ORDER BY u.username`,
  ]);
  return html.async`<div class=-head>${t`Send message`}</div>
  <form class="-body u2-stack">
    <u2-fields>
      ${t`To`} <u2-combobox><select name=to aria-label="${t`To`}">
        <option value=all>${t`All users with SMS`}</option>
        <optgroup label="${t`Groups`}">${groupRows.map((g) => html`<option value="grp:${g.id}">${g.name} (${g.phones})</option>`)}</optgroup>
        <optgroup label="${t`Users`}">${userRows.map((u) => html`<option value="usr:${u.usr_id}">${u.username ?? "#" + u.usr_id}</option>`)}</optgroup>
      </select></u2-combobox>
      ${t`Text`} <textarea name=text required rows=3></textarea>
    </u2-fields>
    <div><button data-send>${t`Send`}</button></div>
  </form>`;
}

export async function phones(node: Node): Promise<HtmlString> {
  const t = node.app.t;
  const [rows, claims] = await Promise.all([typeContacts(node.app.db, "phone"), pendingContacts(node.app, "phone")]);
  const labels = {
    approve: await t`Approve without code`,
    main: await t`Make main number`,
    test: await t`Send a test SMS`,
    del: await t`Delete this phone number?`,
    pending: await t`pending`,
  };
  const body = rows.length || claims.length
    ? [...rows.map((p) => phone(p, labels)), ...claims.map((c) => claim(c, labels))]
    : html`<tr><td colspan=6>${await t`No phone numbers yet.`}`;

  return html.async`<div class=-head>${t`Phone numbers`} (${rows.length})</div>
  <table class=u2-table>
    <thead><tr>
      <th>${t`User`}
      <th>${t`Number`}
      <th>${t`Main`}
      <th>${t`Verified`}
      <th>${t`Last error`}
      <th>
    <tbody>${body}
  </table>`;
}

function phone(p: Row, labels: Record<string, string>) {
  return html`<tr>
    <td>${p.username ?? "#" + p.usr_id}
    <td>${p.address}
    <td>${p.main ? "✓" : ""}
    <td>${u2.el.time(p.created)}
    <td>${p.error ? html`<span class=u2-badge title="${p.error}">${String(p.error).slice(0, 24)}</span>` : ""}
    <td>
      ${p.main ? "" : html`<button type=button class=u2-unstyle data-main="${p.address}" title="${labels.main}">★</button>`}
      <button type=button class=u2-unstyle data-test="${p.address}" title="${labels.test}"><u2-ico icon=send>➤</u2-ico></button>
      <button type=button class=u2-unstyle data-delete="${p.address}" aria-label="${labels.del}" u2-confirm="${labels.del}"><u2-ico icon=delete>✕</u2-ico></button>`;
}

/** A number someone claimed but has not proven yet — it belongs to no user until they do. */
function claim(c: Row, labels: Record<string, string>) {
  return html`<tr>
    <td>${c.username ?? "#" + c.usr_id}
    <td>${c.address}
    <td>
    <td><span class=u2-badge>${labels.pending}</span>
    <td>
    <td><button type=button class=u2-unstyle data-approve="${c.usr_id}:${c.address}" title="${labels.approve}">✓</button>`;
}
