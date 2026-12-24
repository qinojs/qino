import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";
import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";
import { html } from "@qino/pub/html.js";

import { day, money } from "../../fin/pub/money.js";

const t = tAll.in("fin");

initNode("cont.fin.my.subscriptions", async (el) => {
  const node = api.cms.node(Number(cms.el.nid(el)));
  const list = el.querySelector("[data-subscriptions]");
  if (!list) return; // signed out
  const msg = el.querySelector(".-msg");
  const [what, price, renews, ends, month, year, cancel, cancelConfirm, empty, error] = await Promise.all([
    t`Subscription`,
    t`Price`,
    t`Renews`,
    t`Ends`,
    t`month`,
    t`year`,
    t`Cancel subscription`,
    t`Cancel this subscription? It ends with the period under way.`,
    t`No subscriptions.`,
    t`Error loading.`,
  ]);
  const show = (value = "") => void (msg.value = value);
  const every = (s) => `${Number(s.count) > 1 ? `${s.count} ` : ""}${s.unit === "month" ? month : year}`;

  const load = async () => {
    try {
      const rows = await node.api.post({});
      list.innerHTML = rows.length
        ? html`<table class=u2-table>
          <thead><tr>
            <th>${what}
            <th>${price}
            <th>${renews}
            <th>${ends}
            <th>
          <tbody>${rows.map((s) => html`<tr data-id="${s.id}">
            <td>${s.label} ${s.detail ? html`<small>${s.detail}</small>` : ""}
            <td>${money(s.amount, s.currencyCode)} / ${every(s)}
            <td>${s.end_date ? "" : day(s.next)}
            <td>${day(s.end_date)}
            <td>${s.end_date ? "" : html`<button type=button data-cancel>${cancel}</button>`}`)}
        </table>`
        : html`${empty}`;
    } catch (e) {
      list.textContent = error;
      show(e?.message || String(e));
    }
  };

  el.addEventListener("click", async (event) => {
    const id = event.target.closest("[data-id]")?.dataset.id;
    if (!id || !event.target.closest("[data-cancel]") || !confirm(cancelConfirm)) return;
    show();
    try {
      await node.api.post({ cancel: id });
      await load();
    } catch (e) { show(e?.message || String(e)); }
  });

  load();
});
