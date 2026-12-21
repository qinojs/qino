import { api } from "@qino/pub/api.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("cont.sites.signup", (el) => {
  const node = api.cms.node(Number(cms.el.nid(el)));

  el.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    const msg = form.querySelector(".-msg");
    const button = event.submitter ?? form.querySelector("button:not([type=button])");
    const data = Object.fromEntries(new FormData(form, button));
    button.disabled = true;
    try {
      const response = await node.api.post({ [form.dataset.send]: data });
      if (response?.url) return location.href = response.url;
      msg.value = response?.message || "";
      button.disabled = !!response?.ok;
      form.toggleAttribute("data-sent", !!response?.ok);
      if (response?.ok) toMailbox(form, data.email);
    } catch (e) {
      msg.value = e?.message || String(e);
      button.disabled = false;
    }
  });

  const form = el.querySelector("form[data-send=request]");
  if (form) addressField(form, node);
});

/** Where the mailboxes of the large providers are; for others nobody knows. The address stays in the browser. */
const MAILBOXES = [
  ["Gmail", "https://mail.google.com/mail/", /^(gmail|googlemail)\.com$/],
  ["Outlook", "https://outlook.live.com/mail/", /^((outlook|hotmail|live)\.[a-z.]+|msn\.com)$/],
  ["GMX", "https://www.gmx.ch/", /^gmx\.ch$/],
  ["GMX", "https://www.gmx.at/", /^gmx\.at$/],
  ["GMX", "https://www.gmx.net/", /^gmx\.(net|de|li|eu|org|info|biz)$/],
  ["GMX", "https://www.gmx.com/", /^gmx\.(com|us|co\.uk)$/],
  ["WEB.DE", "https://web.de/", /^web\.de$/],
  ["Bluewin", "https://email.bluewin.ch/", /^bluewin\.ch$/],
  ["iCloud", "https://www.icloud.com/mail", /^(icloud|me|mac)\.com$/],
  ["Yahoo", "https://mail.yahoo.com/", /^(yahoo\.[a-z.]+|ymail\.com|rocketmail\.com)$/],
  ["Proton Mail", "https://mail.proton.me/", /^(proton\.me|protonmail\.(com|ch)|pm\.me)$/],
  ["AOL", "https://mail.aol.com/", /^aol\.[a-z.]+$/],
];

/** A button to the mailbox, once the mail is on its way. */
function toMailbox(form, email = "") {
  const domain = email.trim().toLowerCase().split("@").pop(), found = MAILBOXES.find(([, , domains]) => domains.test(domain));
  const box = form.querySelector(".-mailbox");
  if (!box || !found) return;
  const link = box.querySelector("a");
  link.href = found[1];
  link.textContent = link.dataset.label.replace("%", found[0]);
  box.hidden = false;
  link.focus();
}

/** The address follows the title until the visitor chooses one. */
function addressField(form, node) {
  const { title, name } = form.elements;
  const shown = form.querySelector(".-name"), wrong = form.querySelector(".-wrong"), choose = form.querySelector("[data-choose]");
  let timer, last = 0;

  const look = (vars) => {
    const mine = ++last;
    clearTimeout(timer);
    if (name.hidden) name.value = ""; // sent before the answer is here: the server takes the title
    timer = setTimeout(async () => {
      const found = await node.api.post({ name: vars }).catch(() => {});
      if (!found || mine !== last) return;
      if (name.hidden) shown.value = name.value = found.name;
      wrong.value = found.message;
    }, 250);
  };

  title.addEventListener("input", () => {
    if (!name.hidden) return;
    if (title.value.trim()) return look({ title: title.value });
    last++;
    clearTimeout(timer);
    name.value = wrong.value = "";
    shown.value = "…";
  });
  name.addEventListener("input", () => look({ chosen: name.value }));
  choose.addEventListener("click", () => {
    last++;
    clearTimeout(timer);
    name.hidden = false;
    name.required = shown.hidden = choose.hidden = true;
    name.focus();
  });
}
