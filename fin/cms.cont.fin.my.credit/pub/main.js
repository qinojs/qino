import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";
import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";
import { html } from "@qino/pub/html.js";

import { money } from "../../fin/pub/money.js";

const t = tAll.in("fin");

initNode("cont.fin.my.credit", async (el) => {
  const box = el.querySelector("[data-credit]");
  if (!box) return; // signed out
  const msg = el.querySelector(".-msg");
  const [balance, empty, error] = await Promise.all([t`Credit`, t`No credit.`, t`Error loading.`]);
  try {
    const { balances, moves } = await api.cms.node(Number(cms.el.nid(el))).api.post({});
    box.innerHTML = html`<p><strong>${balance}</strong>
      ${balances.length ? balances.map((b) => money(b.amount, b.currency)).join(" · ") : empty}</p>
      ${moves.length ? html`<table class=u2-table>${moves.map((m) => html`<tr>
        <td><u2-time datetime=${m.created * 1000} type=date></u2-time>
        <td>${money(m.amount, m.currency)}
        <td>${m.text}`)}
      </table>` : ""}`;
  } catch (e) {
    box.textContent = error;
    msg.value = e?.message || String(e);
  }
});
