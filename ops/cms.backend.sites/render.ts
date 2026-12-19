import { errMsg, html } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { ask } from "@qino/qino/sites";
import * as u2 from "@qino/qino/u2";

import manifest from "./manifest.json" with { type: "json" };

import type { App, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Site } from "@qino/qino/sites";

const { name: NAME } = manifest;
const SIGNUP = "cms.cont.sites.signup";

export function render(node: Node): Promise<HtmlString> {
  const t = node.app.t.in(NAME);
  return html.async`<div class=u2-flex>
    <div class=u2-card cms-part=list>${list(node)}</div>
    <div class=u2-card>
      <div class=-head><span>${t`Sign-up`}</span></div>
      ${mailMissing(node.app)}
      <settings-editor source="/api/core/settings/cms.cont.sites.signup"></settings-editor>
      ${invitations(node.app)}
    </div>
  </div>`;
}

/** Without mail the form still works by invitation, but some of it is missing, and nobody would see why. */
async function mailMissing(app: App) {
  if (await app.settings["messaging.email"].address) return "";
  const t = app.t.in(NAME), page = await (await cms(app).nodeByModule("cms.backend.superuser.messaging.email"))?.page();
  return html.async`<u2-alert open variant=warning>
    ${t`No mail account is set up: signing up takes an invitation, and owners can't ask for a login link. Who sets no password gets locked out.`}
    ${page && await page.isReadable() ? html.async`<a href="${page.url()}">${t`Set up mail`}</a>` : ""}
  </u2-alert>`;
}

/** A link per code, ready to be sent: it opens the form with the code filled in. */
async function invitations(app: App) {
  const t = app.t.in(NAME), page = await (await cms(app).nodeByModule(SIGNUP))?.page();
  const codes = String(await app.settings[SIGNUP]?.invites ?? "").split(/[\s,]+/).filter(Boolean);
  if (!page || !codes.length) return "";
  const base = new URL(await page.urlSeo(app.languages.def) || `?cmspid=${page.id}`, await app.url());
  return html.async`<div><strong>${t`Invitation links`}</strong>${codes.map((code) => {
    const url = new URL(base);
    url.searchParams.set("invite", code);
    return html`<br><a href="${url.href}">${url.href}</a>`;
  })}</div>`;
}

export function list({ app }: Node): Promise<HtmlString> {
  return ask(app, "list").then(
    (sites) => renderList(app, sites as Site[]),
    (e) => html.async`<div class=-head><span>${app.t.in(NAME)`Sites`}</span></div>
      <div>${app.t.in(NAME)`The process that runs the sites does not answer`}: ${errMsg(e)}</div>`,
  );
}

const bytes = (n: number) => html`<u2-bytes>${n}</u2-bytes>`;
const time = (ms?: number) => ms ? u2.el.time(Math.round(ms / 1000)) : "–";

export function renderList(app: App, sites: Site[]): Promise<HtmlString> {
  const t = app.t.in(NAME);
  return html.async`<div class=-head>
      <span>${t`Sites`}</span>
      <button type=button data-refresh>${t`Refresh`}</button>
    </div>
    <u2-table><table class="u2-table -Sticky">
      <thead><tr>
        <th>${t`Site`}
        <th>${t`Owner`}
        <th>${t`State`}
        <th>${t`Created`}
        <th>${t`Last used`}
        <th class=-num>${t`Storage`}
        <th class=-num>${t`Limit (MB)`}
        <th class=-num>${t`Mails a day`}
        <th>
      <tbody>${sites.map((site) => renderRow(app, site))}
      <tfoot><tr>
        <th colspan=5>${sites.length} ${t`sites`}
        <td class=-num>${bytes(sites.reduce((sum, s) => sum + s.bytes, 0))}
        <td colspan=3>
    </table></u2-table>`;
}

function renderRow(app: App, site: Site) {
  const t = app.t.in(NAME);
  const limit = (key: "mb" | "mails", label: Promise<string>) =>
    html.async`<input type=number name=${key} min=0 value=${site[key]} required aria-label="${label}">`;
  const badge = (color: string, text: Promise<string>) => html.async`<small class=u2-badge style="background:${color}">${text}</small>`;
  const state = site.locked ? badge("var(--orange)", t`locked`)
    : site.state === "failed" ? badge("var(--red)", t`failed`)
    : !site.started ? badge("var(--gray)", t`new`)
    : site.state === "awake" ? badge("var(--green)", t`awake`)
    : badge("var(--gray)", t`asleep`);
  return html.async`<tr data-name=${site.name}>
    <td><a href="${site.url}" target=_blank rel=noopener>${site.name}</a><br>${site.title}
    <td><a href="mailto:${site.email}">${site.email}</a>
    <td>${state}
    <td>${time(site.created)}
    <td>${time(site.used)}
    <td class=-num>${bytes(site.bytes)}
    <td class=-num>${limit("mb", t`Limit (MB)`)}
    <td class=-num>${limit("mails", t`Mails a day`)}
    <td class=-actions>
      ${site.locked
        ? html.async`<button type=button data-verb=set data-locked=false>${t`Unlock`}</button>`
        : html.async`<button type=button data-verb=set data-locked=true u2-confirm="${t`Lock this site? Nobody can open it, its owner neither.`}">${t`Lock`}</button>`}
      <button type=button data-verb=copy data-ask="${t`Name of the copy? It has the same content and users, and sends no mails until you allow some.`}">${t`Copy`}</button>
      <button type=button data-verb=pack title="${t`Everything the site needs to run on its own`}">${t`Pack`}</button>
      <button type=button data-verb=remove u2-confirm="${t`Delete this site? It goes offline; its folder is kept on the server.`}">${t`Delete`}</button>`;
}
