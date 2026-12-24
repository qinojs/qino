import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";
import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";
import { html } from "@qino/pub/html.js";

import { day, money } from "../../fin/pub/money.js";

const t = tAll.in("fin");

initNode("cont.fin.my.domains", async (el) => {
  const list = el.querySelector("[data-domains]");
  if (!list) return; // signed out
  const [domain, billed, renews, alias, month, year, empty, error] = await Promise.all([
    t`Domain`,
    t`Billed by`,
    t`Renews`,
    t`Alias of`,
    t`month`,
    t`year`,
    t`No domains.`,
    t`Error loading.`,
  ]);
  const every = (s) => `${Number(s.count) > 1 ? `${s.count} ` : ""}${s.unit === "month" ? month : year}`;
  const running = (s) => !s.end_date || String(s.next) < String(s.end_date).slice(0, 10);
  try {
    const rows = await api.cms.node(Number(cms.el.nid(el))).api.post({});
    list.innerHTML = rows.length
      ? html`<table class=u2-table>
        <thead><tr>
          <th>${domain}
          <th>${billed}
          <th>${renews}
        <tbody>${rows.map((d) => {
          const subs = d.subscriptions.filter(running);
          return html`<tr>
            <td>${d.alias_of ? html`<small>↳</small> ` : ""}<a href="https://${d.name}/" target=_blank rel=noopener>${d.name}</a>
              ${d.alias_of ? html`<br><small>${alias} ${d.alias_of}</small>` : ""}
            <td>${subs.map((s) => html`<div>${s.label} <small>${money(s.amount, s.currencyCode)} / ${every(s)}</small></div>`)}
            <td>${subs.map((s) => html`<div>${day(s.next)}</div>`)}`;
        })}
      </table>`
      : html`${empty}`;
  } catch (e) {
    list.textContent = error;
    el.querySelector(".-msg").value = e?.message || String(e);
  }
});
