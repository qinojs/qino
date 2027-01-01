import { html, safeEqual } from "@qino/qino";
import { backend, renderRowWidgets } from "@qino/qino/cms.backend";

import api, { canManageMembers } from "./nodeApi.ts";
import manifest from "./manifest.json" with { type: "json" };

import type { HtmlString, App, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Groups", de: "Gruppen" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, name);
}

function render(node: Node, { ctx, vars }: { ctx: Ctx; vars?: Record<string, unknown> }) {
  const id = backend.id(ctx.req.url.toURL(), vars);
  return id ? renderDetail(node, id, ctx) : renderOverview(node, ctx);
}

async function renderOverview(node: Node, ctx: Ctx) {
  const { t, db } = node.app;

  if (safeEqual(ctx.req.body?.csrfToken, ctx.csrfToken) && "add" in ctx.req.body) {
    await db.table("grp").insert({ name: String(ctx.req.body.name ?? "") });
    ctx.res.headers.set("Location", ctx.req.url.href); // a reload must not add it again
    ctx.res.status = 302;
    return "";
  }

  const [usersUrl, self, tDelete, rows] = await Promise.all([
    backend.toModuleUrl(node, "cms.backend.users"),
    node.page().then((p) => p.url()),
    t`Delete`,
    db.query`
      SELECT grp.*, (SELECT count(*) FROM usr_grp WHERE usr_grp.grp_id = grp.id) AS members
      FROM grp ORDER BY grp.type, grp.name`,
  ]);

  const trs = rows.map((vs) => {
    const membersUrl = usersUrl({ grp_id: vs.id });
    return html`<tr itemid=${vs.id} u2-href>
      <td>${vs.id}
      <td><a href="${backend.toUrl(self, { id: vs.id })}">${vs.name}</a>
      <td>${vs.type}
      <td style="text-align:right">${
        membersUrl ? html`<a href="${membersUrl}">${Number(vs.members)}</a>` : Number(vs.members)
      }
      <td class=-delete><button class=u2-unstyle aria-label="${tDelete}" u2-confirm><u2-ico icon=delete>✕</u2-ico></button>`;
  });

  return html.async`<div class=u2-flex>
  <div class=u2-card>
    <div class=-head>${t`Add group`}</div>
    <form method=post style="padding:0">
      <input type=hidden name=csrfToken value="${ctx.csrfToken}">
      <table class=u2-table style="white-space:nowrap">
        <tr>
          <th style="width:6em"> ${t`Name`}:
          <td> <input type=text name=name required>
        <tr>
          <th>
          <td> <button name=add>${t`add`}</button>
      </table>
    </form>
  </div>

  <div class=u2-card>
    <div class=-head>${t`Groups`}</div>
    <div style="overflow:auto; padding:0">
      <table class=u2-table>
        <thead>
          <tr>
            <th> ID
            <th> ${t`Name`}
            <th> ${t`Type`}
            <th> ${t`Members`}
            <th width=20>
        <tbody>
          ${trs}
      </table>
    </div>
  </div>
</div>`;
}

async function renderDetail(node: Node, id: number, ctx: Ctx) {
  const { t, db } = node.app;

  const vs = await db.row`SELECT * FROM grp WHERE id = ${id}`;
  if (!vs) return html.async`<div class=u2-card><div>${t`Group not found.`}</div></div>`;

  const [usersUrl, canManage, tRemove, members] = await Promise.all([
    backend.toModuleUrl(node, "cms.backend.users"),
    canManageMembers(id),
    t`Remove`,
    db.query`
      SELECT usr.id, usr.username, usr.given_name, usr.family_name
      FROM usr JOIN usr_grp ON usr.id = usr_grp.usr_id
      WHERE usr_grp.grp_id = ${id} ORDER BY usr.family_name, usr.given_name`,
  ]);

  const memberRows = members.map((m) => {
    const label = [m.given_name, m.family_name].filter(Boolean).join(" ") || m.username || m.id;
    const userUrl = usersUrl({ id: m.id });
    return html`<tr u2-href>
      <td>${userUrl ? html`<a href="${userUrl}">${label}</a>` : label}
      <td>${m.username}
      <td>${canManage ? html`<button class="u2-unstyle -remove" data-usr=${m.id} aria-label="${tRemove}" u2-confirm><u2-ico icon=delete>✕</u2-ico></button>` : ""}`;
  });

  return html.async`<div class=u2-flex itemid="${id}">
  <div class=u2-card>
    <div class=-head>${t`Group`} ${vs.id}</div>
    <div style="overflow:auto; padding:0">
      <table class="u2-table -detail">
        <tr>
          <th> ${t`Name`}:
          <td> <input name=name value="${vs.name}">
        <tr>
          <th> ${t`Type`}:
          <td> <input name=type value="${vs.type}">
        <tr>
          <th> ${t`Members see each other`}:
          <td> <input type=checkbox name=members_visible ${vs.members_visible ? "checked" : ""} ${ctx.user?.superuser ? "" : "disabled"}>
      </table>
    </div>
  </div>

  <div class="u2-card -members">
    <div class=-head>${t`Members`} (${members.length})</div>
    <table class=u2-table style="width:auto">
      ${memberRows}
    </table>
    ${canManage
      ? html.async`<form class=-body data-add-member>
      <cms-user-input name=usr placeholder="${t`Name or whole email address`}" aria-label="${t`User`}" required></cms-user-input>
      <button>${t`add`}</button>
    </form>`
      : html.async`<div class=-body>${t`You can only add users to groups you are a member of yourself.`}</div>`}
  </div>
  ${renderRowWidgets(node, "grp", id)}
</div>`;
}

export function backendDashboardWidget(app: App, page: Node): Promise<HtmlString> {
  const t = app.t;
  const grpRows = Promise.all([app.db.query`
    SELECT grp.id, grp.name, (SELECT count(*) FROM usr_grp WHERE usr_grp.grp_id = grp.id) AS members
     FROM grp ORDER BY members DESC, grp.name LIMIT 5`, page.url()]).then(([grps, pageUrl]) =>
    grps.length
      ? html.async`<table class=u2-table style="white-space:nowrap;margin-top:1px">
  <thead><tr><th>${t`Group`}<th>${t`Members`}
  <tbody>${grps.map((row) => html`<tr u2-href><td><a href="${backend.toUrl(pageUrl, { id: row.id })}">${row.name}</a><td>${Number(row.members)}`)}
</table>`
      : html.raw(""));

  return html.async`<div style="overflow:auto; padding:0">${grpRows}</div>`;
}

export const cms = {
  node: {
    access: 1,
    js: ["pub/main.js"],
    render,
    api,
  },
};
