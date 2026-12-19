import { html } from "@qino/qino";
import { create, overview, renew, setBudgets, setUserBudget } from "@qino/qino/ai.proxy";
import { backend } from "@qino/qino/cms.backend";
import * as u2 from "@qino/qino/u2";

import manifest from "./manifest.json" with { type: "json" };

import type { App, HtmlString } from "@qino/qino";
import type { Overview } from "@qino/qino/ai.proxy";
import type { Node } from "@qino/qino/cms";

const { name: NAME } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, NAME, { en: "AI proxy", de: "KI-Proxy" });
}

export async function uninstall({ app }: { app: App }): Promise<void> {
  await backend.uninstall(app, NAME);
}

function render(node: Node): Promise<HtmlString> {
  const t = node.app.t.in(NAME);
  return html.async`<div class=u2-flex data-keep="${t`Keep this key now: it is not shown again.`}">
    <div class=u2-card cms-part=list>${list(node)}</div>
    <form class=u2-card>
      <div class=-head>${t`New client`}</div>
      <label>${t`Name`}<br><input name=name required maxlength=64 pattern="[A-Za-z0-9_\\-]+"></label>
      <small>${t`One per server or program. Its users get their own keys from it, each with a budget.`}</small>
      <button>${t`Create key`}</button>
    </form>
  </div>`;
}

const usd = (value: number) => value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 4 });

async function list({ app }: Node): Promise<HtmlString> {
  const t = app.t.in(NAME);
  const clients = await app.db.query`SELECT id, name, created FROM ai_proxy_client ORDER BY name`;
  const all = await Promise.all(clients.map(async (c) => ({ id: Number(c.id), name: String(c.name), created: Number(c.created), ...await overview(app, Number(c.id)) })));
  return html.async`<div class=-head>
      <span>${t`This month, in USD`}</span>
      <button type=button data-refresh>${t`Refresh`}</button>
    </div>
    <u2-table><table class="u2-table -Sticky">
      <thead><tr>
        <th>${t`Client`}
        <th>${t`Created`}
        <th class=-num>${t`Calls`}
        <th class=-num>${t`Used`}
        <th class=-num>${t`Budget`}
        <th class=-num>${t`Budget per user`}
        <th>
      <tbody>${all.length ? all.map((client) => renderClient(app, client)) : html.async`<tr><td colspan=7>${t`No clients yet`}`}
    </table></u2-table>
    <small>${t`Used is what the models cost by their prices, not an invoice. Calls of models without a price are not in it.`}</small>`;
}

type Client = Overview & { id: number; name: string; created: number };

function renderClient(app: App, client: Client) {
  const t = app.t.in(NAME);
  const budget = (name: string, value: number, label: Promise<string>) =>
    html.async`<input type=number name=${name} min=0 step=any value=${value} required aria-label="${label}">`;
  const calls = (u: { calls: number; unpriced: number }) =>
    html.async`${u.calls}${u.unpriced ? html.async` <small>(${u.unpriced} ${t`without price`})</small>` : ""}`;
  return html.async`<tr data-client=${client.id}>
      <th>${client.name}
      <td>${u2.el.time(client.created)}
      <td class=-num>${calls(client)}
      <td class=-num>${usd(client.cost)}
      <td class=-num>${budget("budget", client.budget, t`Budget`)}
      <td class=-num>${budget("userBudget", client.userBudget, t`Budget per user`)}
      <td class=-actions>
        <button type=button data-verb=renew u2-confirm="${t`New key for this client? The old one and those of its users stop working at once.`}">${t`New key`}</button>
        <button type=button data-verb=remove u2-confirm="${t`Delete this client with its users and what they used? Its keys stop working at once.`}">${t`Delete`}</button>
    ${Object.entries(client.users).map(([name, user]) => html.async`<tr data-client=${client.id} data-user="${name}">
      <td class=-user colspan=2>${name}
      <td class=-num>${calls(user)}
      <td class=-num>${usd(user.cost)}
      <td class=-num>${budget("budget", user.budget, t`Budget`)}
      <td colspan=2>`)}`;
}

/** `create` and `renew` answer the key, this once. */
async function api({ app }: Node, vars: Record<string, unknown>): Promise<unknown> {
  const { verb, name, user, budget, userBudget } = vars, id = Number(vars.client);
  if (verb === "create") return { key: await create(app, String(name ?? "")) };
  if (verb === "renew") return { key: await renew(app, id) };
  if (verb === "remove") await app.db.table("ai_proxy_client").delete(id);
  else if (verb === "set" && user !== undefined) await setUserBudget(app, id, String(user), budget);
  else if (verb === "set") await setBudgets(app, id, { budget, userBudget });
  else return false;
  return { ok: true };
}

export const cms = {
  node: {
    access: 1,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
    render,
    api,
    parts: { list },
  },
};
