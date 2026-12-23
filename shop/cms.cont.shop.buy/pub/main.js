// As buy1: the form is checked (terms), then the order tried; what blocks it comes as a message.
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";
import { order, pay } from "../../cms.shop/pub/shop.js";

initNode("cont.shop.buy", (form) => {
  form.addEventListener("click", (e) => {
    const back = e.target.closest(".-back");
    if (back) { e.preventDefault(); location.href = back.closest("a").href; }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = form.querySelector(".-buy");
    const done = new URL(form.dataset.success || location.href, location.href).href;
    button.disabled = true;
    const res = await order(done).catch((err) => ({ errors: { order: err.message } }));
    const errors = Object.values(res.errors ?? {}).filter(Boolean);
    if (errors.length) alert(`${form.dataset.errors}:\n\n${errors.join("\n")}`);
    // the order stands, only the payment did not start: ask, then try again, else on to the end
    let started = res;
    while (started.paymentFailed && confirm(form.dataset.paymentFailed)) started = await pay(res.order, done).catch(() => started);
    if (started.redirect) location.href = started.redirect;
    else if (res.ok) location.href = done;
    else cms.reloadNode(cms.el.nid(form));
  });
});
