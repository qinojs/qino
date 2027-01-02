import { html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { every, badge, money, rowLink, rowLinks, WIDGET_ROWS, widgetList } from "@qino/qino/cms.backend.fin";
import { nameOf } from "@qino/qino/fin";
import { billable, blockers, domains, get, hosts, KINDS, kindOf, open, OURS, ours, overbilled, registrars, running, sources, sourceTypes, subscriptionsBy } from "@qino/qino/fin.hosting";
import { subscriptions } from "@qino/qino/fin.subscription";

import type { App, HtmlString, Row, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Kind } from "@qino/qino/fin.hosting";

const selected = (yes: boolean) => yes ? " selected" : "";

export function render(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  const url = ctx.req.url.toURL();
  const name = url.searchParams.get("id");
  return name ? detail(node, name) : overview(node, url);
}

/** Those who have a domain. */
const customers = (app: App) =>
  app.db.query`SELECT id, given_name, family_name, organization FROM usr WHERE id IN (SELECT usr_id FROM fin_hosting_domain)`;

/** A customer, searched for (`{ users }` of the node api), or "Ours" (`OURS`); `empty` stands for none. */
async function customerSelect(app: App, current: unknown, empty: string | Promise<string>, name = "usrId") {
  const id = current == null || current === "" ? undefined : Number(current);
  const user = id ? await app.db.row`SELECT id, given_name, family_name, organization FROM usr WHERE id = ${id}` : undefined;
  return html.async`<u2-combobox data-customer><select name=${name} aria-label="${app.t`Customer`}">
    <option value="">${empty}
    <option value=${OURS}${selected(id === OURS)}>${app.t`Ours`}
    ${user ? html`<option value="${user.id}" selected>${nameOf(user)}` : ""}
  </select></u2-combobox>`;
}

/** Whose a domain is: its customer, linked; "Ours"; or nothing yet. */
const ownerCell = (app: App, d: Row, names: Map<number, string>, partyLink: Awaited<ReturnType<typeof rowLinks>>) =>
  ours(d) ? app.t`Ours` : d.usr_id == null ? "" : partyLink(d.usr_id, names.get(Number(d.usr_id)));

function aliasSelect(app: App, all: Row[], current: unknown, except = "") {
  return html.async`<u2-combobox><select name=aliasOf aria-label="${app.t`Alias of`}"><option value="">—${all.filter((d) => !d.alias_of && d.name !== except).map((d) =>
    html`<option${selected(d.name === current)}>${d.name}`)}</select></u2-combobox>`;
}

/** What a subscription is for, in a word: domain, hosting, or other. */
const kindWord = (app: App, kind: Kind | undefined) =>
  kind === "domain" ? app.t`Domain` : kind === "hosting" ? app.t`Hosting` : app.t`Other`;

/** Per period: "CHF 240.00 / year". */
const price = (app: App, s: Row) =>
  html.async`${money(s.amount, s.currencyCode)} / ${every(app, s.unit, s.count)}`;

/** What we bill a domain for (`billable`) without a running subscription for it. */
const unbilled = (d: Row, subs: Row[]) => billable(d).filter((kind) => !subs.some((s) => running(s) && kindOf(s) === kind));

/** What we bill for, without a running subscription for it. */
const notBilledBadge = (app: App, kind: Kind | undefined) => badge(html.async`${kindWord(app, kind)} ${app.t`not billed`}`, "--orange");

/** "billed, not registered", or "billed, not hosted": a subscription we bill for nothing (`overbilled`). */
const overbilledBadge = (app: App, kind: Kind | undefined) =>
  badge(html.async`${kindWord(app, kind)} ${kind === "domain" ? app.t`billed, not registered` : app.t`billed, not hosted`}`, "--red");

/** What a domain is billed by, each subscription with what it is for; what we bill for (`billable`)
 *  without a running subscription for it, and what we bill without registering or hosting it. */
function billing(app: App, d: Row, subs: Row[]) {
  const live = subs.filter(running);
  return html.async`${live.map((s) => html.async`<div><small>${kindWord(app, kindOf(s))}</small> ${s.label} <small>${price(app, s)}</small></div>`)}
    ${unbilled(d, live).map((kind) => notBilledBadge(app, kind))}
    ${overbilled(d, live).map((kind) => overbilledBadge(app, kind))}`;
}

/** The fields of a domain: where it is registered and hosted; an alias has no host. */
const placeFields = (app: App, d: Row | undefined) => html.async`
  ${app.t`Registrar`} <input name=registrar value="${d?.registrar}">
  ${d?.alias_of ? "" : html.async`${app.t`Host`} <input name=host value="${d?.host}">`}`;

/** What is still to do — domains we bill for without a customer, or a customer's without a
 *  subscription for what we bill —, and the sources' sync; nothing but the sync when all is done. */
async function openCard(node: Node, pageUrl: string): Promise<HtmlString> {
  const app = node.app;
  const t = app.t;
  const [todo, from] = await Promise.all([open(app), Promise.all([registrars(app), hosts(app)])]);
  const names = from.flat().map((s) => s.name);
  return html.async`<div class=u2-card style="flex:1 1 100%">
    <div class=-head>${t`To do`} <small>${todo.length}</small>
      ${names.length ? html.async`<button data-sync style="margin-left:auto">${t`Sync`} <small>${names.join(", ")}</small></button>` : ""}</div>
    ${todo.length ? html.async`<table class=u2-table>${todo.map((item) => todoRow(app, pageUrl, item))}</table>`
      : html.async`<p>${t`Every domain we register or host has a customer and is billed.`}`}
  </div>`;
}

/** A domain to act on: what is missing, where it is, until when. */
const todoRow = (app: App, pageUrl: string, { domain, missing, kind }: Awaited<ReturnType<typeof open>>[number]) => html.async`<tr u2-href>
  <td style="white-space:nowrap">${nameCell(pageUrl, domain)}
  <td>${missing === "customer" ? badge(app.t`no customer`, "--red")
    : missing === "service" ? overbilledBadge(app, kind)
    : notBilledBadge(app, kind)}
  <td>${kind === "hosting" ? domain.host : domain.registrar}
  <td>${kind !== "hosting" && domain.expires ? html.async`<small>${app.t`until`} ${String(domain.expires).slice(0, 10)}</small>` : ""}`;

/** The fields of a source, as its dialog shows them (`data-source-dialog`); `current` to change one. */
function sourceFields(app: App, types: string[], current?: Row) {
  const t = app.t;
  return html.async`<template><u2-fields>
    ${t`Name`} <input name=name required value="${current?.name}" placeholder=s3>
    ${t`Type`} <select name=type>${types.map((type) => html`<option${selected(type === current?.type)}>${type}`)}</select>
    ${t`URL`} <input name=url value="${current?.url}" placeholder="https://s3.example.com:8443">
    ${t`User`} <input name=user value="${current?.user}" autocomplete=off>
    ${t`Secret`} <input name=secret type=password autocomplete=new-password placeholder="${current?.secret ? t`unchanged` : ""}">
  </u2-fields></template>`;
}

/** Where the domains are synced from — accounts, servers —, and adding or changing one in a dialog. */
async function sourcesCard(app: App): Promise<HtmlString> {
  const t = app.t;
  const list = await sources(app), types = sourceTypes(app);
  const names = Object.keys(types);
  return html.async`<div class=u2-card>
    <div class=-head>${t`Sources`}</div>
    ${list.length ? html.async`<table class=u2-table>${list.map((s) => html.async`<tr>
      <td>${s.name}
      <td>${types[String(s.type)] ? s.type : badge(html.async`${s.type} ${t`not installed`}`, "--red")}
      <td>${s.url}
      <td>${s.user}
      <td style="white-space:nowrap"><button data-source-dialog>${t`Edit`}</button>${sourceFields(app, names, s)}
        <button data-remove-source="${s.name}" u2-confirm="${t`Remove this source? Its domains stay.`}">${t`Remove`}</button>`)}
    </table>` : ""}
    <div><button data-source-dialog>${t`Add`}</button>${sourceFields(app, names)}</div>
  </div>`;
}

/** The name, or "↳ alias" below its domain. */
const nameCell = (pageUrl: string, d: Row) =>
  html`${d.alias_of ? html`<small>↳</small> ` : ""}<a href="${backend.toUrl(pageUrl, { id: d.name })}">${d.name}</a>`;

/** All domains with owner, registrar, host and what they are billed by; a new one. */
async function overview(node: Node, url: URL): Promise<HtmlString> {
  const app = node.app, { t } = app;
  const id = url.searchParams.get("usr"), usr = id ? Number(id) : undefined;
  const search = (url.searchParams.get("search") ?? "").trim().toLowerCase();
  const [pageUrl, all, subs, users, partyLink] = await Promise.all([
    node.page().then((p) => p.url()), domains(app, usr), subscriptionsBy(app, usr), customers(app),
    rowLinks(node, "cms.backend.fin.party"),
  ]);
  const names = new Map(users.map((u) => [Number(u.id), nameOf(u)]));
  const rows = search ? all.filter((d) => String(d.name).includes(search)) : all;
  // an alias folds under its domain, unless searched for or still to bill
  const folds = (d: Row) => !!d.alias_of && !search && !unbilled(d, subs.get(String(d.name)) ?? []).length;
  const aliasesOf = Map.groupBy(all.filter(folds), (d) => d.alias_of);
  return html.async`<div class=u2-flex>
  ${openCard(node, pageUrl)}
  ${sourcesCard(app)}
  <div class=u2-card style="flex:1 1 40rem; min-width:0">
    <div class=-head>${t`Domains`} <small>${rows.length}</small>
      <button data-prune style="margin-left:auto" u2-confirm="${t`Remove every domain without subscription, alias, hosting or registrar sync?`}">${t`Remove unlinked`}</button></div>
    <form action="${pageUrl}">${backend.toFields(pageUrl)}
      <input type=search name=search value="${search}" placeholder="${t`Domain`}">
      ${customerSelect(app, usr, t`All customers`, "usr")}
      <button>${t`Filter`}</button>
    </form>
    ${rows.length ? html.async`<div style="overflow:auto; max-height:70vh; padding:0">
      <table class=u2-table>
      <thead><tr>
        <th>${t`Domain`}
        <th>${t`Customer`}
        <th>${t`Registrar`}
        <th>${t`until`}
        <th>${t`Host`}
        <th>${t`Billed by`}
      <tbody>${rows.map((d) => html.async`<tr${folds(d) ? html` data-alias-of="${d.alias_of}" hidden` : ""}>
        <td style="white-space:nowrap">${nameCell(pageUrl, d)}${aliasesOf.has(d.name)
          ? html` <button data-aliases="${d.name}" class=u2-unstyle>+${aliasesOf.get(d.name)?.length}</button>` : ""}
        <td>${ownerCell(app, d, names, partyLink)}
        <td>${d.registrar}
        <td style="white-space:nowrap">${d.expires ? String(d.expires).slice(0, 10) : ""}
        <td>${d.host}
        <td>${billing(app, d, subs.get(String(d.name)) ?? [])}`)}
    </table></div>` : html.async`<p>${t`No domains yet`}`}
  </div>
  <div class=u2-card>
    <div class=-head>${t`New domain`}</div>
    <form class=u2-stack data-save>
      <u2-fields>
        ${t`Domain`} <input name=name required placeholder="example.ch">
        ${t`Customer`} ${customerSelect(app, usr, "—")}
        ${t`Alias of`} ${aliasSelect(app, all, "")}
        ${placeFields(app, undefined)}
      </u2-fields>
      <div>
        <button>${t`Add`}</button>
      </div>
    </form>
  </div>
</div>`;
}

/** One domain: owner, alias, registrar, host; its aliases; the subscriptions it is billed by; removing it. */
async function detail(node: Node, name: string): Promise<HtmlString> {
  const app = node.app, { t } = app;
  const [pageUrl, d] = await Promise.all([node.page().then((p) => p.url()), get(app, name)]);
  if (!d) return html.async`<div class=u2-card><div>${t`No domain`} ${name}</div></div>`;
  const usrId = d.usr_id == null ? undefined : Number(d.usr_id);
  const [all, users, by, why, monitor, usrSubs] = await Promise.all([
    domains(app),
    customers(app),
    subscriptionsBy(app),
    blockers(app, String(d.name)),
    backend.toModuleUrl(node, "cms.backend.domain_monitor"),
    usrId ? subscriptions(app, usrId) : [],
  ]);
  const subs = by.get(String(d.name)) ?? [];
  // the owner's running subscriptions that are for nothing yet
  const free = usrSubs.filter((s) => !s.ref && running(s));
  const aliases = all.filter((a) => a.alias_of === d.name);
  const owner = users.find((u) => Number(u.id) === usrId);
  const monitorUrl = monitor({ id: d.name });
  const reasons: Record<string, Promise<string>> = {
    synced: t`A sync brings it back.`,
    aliases: t`It has aliases.`,
    running: t`Subscriptions still run for it.`,
    unpaid: t`An invoice of its subscriptions is unpaid.`,
  };
  const held = (await Promise.all(why.map((w) => reasons[w]))).join(" ");
  const kinds = d.alias_of ? ["domain" as const] : KINDS;
  return html.async`<div class=u2-flex>
  <div class=u2-card>
    <div class=-head><a href="${pageUrl}">${t`Domains`}</a> › ${d.name}</div>
    <form data-save="${d.name}">
      <u2-fields>
        ${d.alias_of ? "" : html.async`${t`Customer`} ${customerSelect(app, d.usr_id, "—")}`}
        ${t`Alias of`} ${aliasSelect(app, all, d.alias_of, String(d.name))}
        ${placeFields(app, d)}
      </u2-fields>
      ${d.expires ? html.async`<p><small>${t`Registered until`} ${String(d.expires).slice(0, 10)}</small>` : ""}
      <button>${t`Save`}</button>
    </form>
    <p>
      <a href="https://${d.name}/" target=_blank rel=noopener>${t`Open`}</a>
      ${monitorUrl ? html.async` · <a href="${monitorUrl}">${t`Domain monitor`}</a>` : ""}
      ${owner ? html.async` · ${rowLink(node, "cms.backend.fin.party", usrId, nameOf(owner))}` : ""}
    </p>
    ${aliases.length ? html.async`<p>${t`Aliases`}: ${html.join(aliases.map((a) => nameCell(pageUrl, a)), ", ")}` : ""}
    ${why.length
      ? html.async`<p><small>${t`It cannot be removed:`} ${held}</small>`
      : html.async`<button data-remove="${d.name}" u2-confirm="${t`Remove this domain?`}">${t`Remove`}</button>`}
  </div>
  <div class=u2-card data-domain="${d.name}">
    <div class=-head>${t`Billed by`}</div>
    ${subs.length ? html.async`<table class=u2-table style="white-space:nowrap">${subs.map((s) => html.async`<tr>
      <td>${kindWord(app, kindOf(s))}
      <td>${rowLink(node, "cms.backend.fin.subscription", s.id, String(s.label))}
      <td style="text-align:end">${price(app, s)}
      <td>${running(s) ? s.next : badge(t`ended`)}
        ${running(s) && overbilled(d, [s]).length ? overbilledBadge(app, kindOf(s)) : ""}
      <td>${running(s) ? html.async`<button data-unlink="${s.id}">${t`Unlink`}</button>` : ""}`)}
    </table>` : html.async`<p>${t`No subscriptions yet`}`}
    ${free.length ? html.async`<form data-link="${d.name}">
      <select name=subscription>${free.map((s) => html`<option value="${s.id}">${s.label}`)}</select>
      <select name=kind>${kinds.map((k) => html.async`<option value=${k}>${kindWord(app, k)}`)}<option value="">${t`Other`}</select>
      <button>${t`Link`}</button>
    </form>` : ""}
  </div>
</div>`;
}

/** A customer's domains, as card on their page (`backendRowWidget`); "" without any. */
export async function userDomains(app: App, id: unknown, page: Node): Promise<HtmlString | string> {
  const usrId = Number(id);
  const [list, subs] = await Promise.all([domains(app, usrId), subscriptionsBy(app, usrId)]);
  if (!list.length) return "";
  const pageUrl = await page.url();
  return html.async`<table class=u2-table>${list.map((d) => html.async`<tr>
    <td style="white-space:nowrap">${nameCell(pageUrl, d)}
    <td>${billing(app, d, subs.get(String(d.name)) ?? [])}`)}
  </table>`;
}

/** How many domains there are, and what is to do about them. */
export async function widget(app: App, page: Node): Promise<HtmlString> {
  const [list, todo, pageUrl] = await Promise.all([domains(app), open(app), page.url()]);
  return html.async`<div><b>${list.length}</b> ${app.t`domains`}${todo.length
    ? html.async` · ${badge(html.async`${todo.length} ${app.t`to do`}`, "--orange")}`
    : ""}</div>
  ${widgetList(todo.slice(0, WIDGET_ROWS).map((item) => todoRow(app, pageUrl, item)))}`;
}
