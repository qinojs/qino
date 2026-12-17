import { item } from "@qino/pub/settings.js";
import { api } from "@qino/pub/api.js";
import { html } from "@qino/pub/html.js";
import { t } from "../js/t.js";

import { root } from "../js/root.js";
import { editSwitch } from "../js/init.js";
import { widget as mountWidget } from "./widget.js";
import { onShortcut } from "../js/shortcut.js";
import "./contentMenu.js";

const nodeId = globalThis.qino?.cms?.nodeId;

const on = (el, events, fn) => events.split(" ").forEach(e => el.addEventListener(e, fn));
const sel = s => s[0] === ">" ? ":scope " + s : s;
const findEl = (el, s) => el.querySelector(sel(s));
const findAll = (el, s) => el.querySelectorAll(sel(s));
const uiState = item(globalThis.qino?.cms?.ui ?? {});
const sidebar = uiState.item("sidebar");
const widgets = uiState.item("widget");
if (!widgets.filled) widgets.set({});

cms.panel = { state: uiState, sidebar, widgets };
cms.panelRoot = root;

/* sidebar */
const SIDEBAR_WIDGETS = {
  tree: { src: "./widgets/tree.js", title: t`Structure`, tip: t`Overview. Create, move, delete pages...` },
  settings: { src: "./widgets/settings.js", title: t`Settings`, tip: t`Settings, files, permissions of the current page` },
  add: { src: "./widgets/add.js", title: t`Modules`, tip: t`Add content, e.g. a text field or a table` },
  more: { src: "./widgets/more.js", title: t`More`, tip: t`CMS feedback, change password...` },
};

const el = Object.assign(document.createElement("div"), { id: "panel", popover: "manual", className: "qgCMS -open -sidebar-open", role: "region", ariaLabel: "CMS Panel" });
// the texts are stored after the first visit: awaiting them is a microtask then
el.innerHTML = await html.async`<div class=-sidebar>
  ${Object.entries(SIDEBAR_WIDGETS).map(([name, { title, tip }]) => html.async`<div class="-item${name === sidebar.value ? " -open" : ""}" itemid=${name}>
    <div id="panel-content-${name}" class=-content tabindex=-1 widget=${name}${name === sidebar.value ? "" : " inert"}></div>
    <button type=button class="-title u2-unstyle" aria-expanded=${name === sidebar.value ? "true" : "false"} aria-controls="panel-content-${name}"><div class=-text title="${tip}">${title}</div></button>
  </div>`)}
  <div class=-sensor></div>
</div>`;
findEl(el, "> .-sidebar").prepend(editSwitch("-item"));
root.prepend(el);
// open once styled: the queue adopts in call order, so ui, off and chrome css are in too
root.host.addStyle("cms.frontend/pub/panel/panel.css").then(() => el.showPopover());

// <img> errors don't bubble, so listen at the root (capture).
root.addEventListener("error", (e) => {
  const src = e.target?.dataset?.audio;
  if (!src) return;
  e.target.replaceWith(Object.assign(document.createElement("audio"), {
    src, controls: true, draggable: true, style: "min-width:calc(var(--rem) * 4.4); width:100%",
  }));
}, true);

const loadWidget = (widget) => {
  const widgetEl = findEl(el, '[widget="' + widget + '"]');
  if (!widgetEl) return;
  if (widgetEl.localName === "qcms-widget") return widgetEl.reload();
  const src = SIDEBAR_WIDGETS[widget]?.src;
  if (!src) return;
  const context = { node: { id: cms.cont.active || nodeId }, dialogs: root };
  const mounted = widgetEl.firstElementChild;
  if (mounted?.reload) return mounted.reload(context); // the active node may have changed
  widgetEl.replaceChildren(mountWidget(src, context));
};

let uiTimer; // a burst of changes (e.g. sidebar + widget) is saved once
uiState.addEventListener("changeIn", () => {
  clearTimeout(uiTimer);
  uiTimer = setTimeout(() => api.core["ctx-settings"](["cms.frontend", "ui"]).put({ value: uiState.get({ silent: true }) }), 200); // why silent?
});

function syncSidebar(value) {
  findAll(el, "> .-sidebar > .-item").forEach((item) => {
    item.classList.remove("-open");
    const content = findEl(item, "> .-content");
    if (content) content.inert = true;
    findEl(item, "> .-title")?.setAttribute("aria-expanded", "false");
  });

  if (value) {
    const item = findEl(el, '> .-sidebar > .-item[itemid="' + value + '"]');
    if (!item) return;
    item.classList.add("-open");
    const content = findEl(item, "> .-content");
    if (content) content.inert = false;
    findEl(item, "> .-title")?.setAttribute("aria-expanded", "true");
    content?.focus({ preventScroll: true });

    el.classList.add("-open");
    loadWidget(value);
  } else {
    el.classList.remove("-open");
  }
}
sidebar.addEventListener("set", e => syncSidebar(e.value));
// The initially open item is only a frame, so fill it here.
if (SIDEBAR_WIDGETS[sidebar.value]) loadWidget(sidebar.value);

el.addEventListener("click", (e) => {
  const titleEl = e.target.closest(".-sidebar > .-item > .-title");
  if (!titleEl) return;
  cms.cont.active = nodeId;
  sidebar.set(titleEl.closest("[itemid]").getAttribute("itemid"));
});

on(findEl(el, "> .-sidebar > .-sensor"), "mouseenter touchstart", () => el.classList.add("-sidebar-open"));
el.addEventListener("focusin", () => el.classList.add("-sidebar-open"));
el.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented || !sidebar.value) return;
  const open = sidebar.value;
  sidebar.set("");
  findEl(el, '> .-sidebar > .-item[itemid="' + open + '"] > .-title')?.focus();
});

on(document, "mousedown touchstart", e => {
  if (e.type === "mousedown" && e.button !== 0) return;
  if (e.composedPath().includes(el)) return;
  el.classList.remove("-sidebar-open");
  sidebar.set("");
});

// shortcuts
onShortcut((key, e) => {
  if (key === "t") {
    cms.cont.active = cms.contPos.active?.pid;
    sidebar.set("tree");
    e.preventDefault();
  }
  if (key === " ") {
    cms.cont.active = cms.contPos.active?.pid;
    sidebar.set("settings");
    e.preventDefault();
  }
  if (key === "v") sidebar.set(sidebar.value === "add" ? "" : "add");
  if (key === "Escape") sidebar.set("");
  if (key === "n") { // n
    sidebar.set("tree");
    setTimeout(() => {
      const inp = findEl(el, "#page-add");
      inp?.focus();
    }, 700);
  }
});

cms.cont.on("upload", (ev) => {
  cms.cont(ev.pid).showWidget("media");
  // the widget's upload button shows the progress
  ev.on("progress", (e) => {
    const button = findEl(el, '[widget=media] .-upload');
    if (!button) return;
    const percent = Math.round(e.loaded * 100 / e.total);
    button.textContent = percent + "%";
    button.style.minWidth = "calc(var(--rem) * 9)";
    button.style.backgroundImage = `linear-gradient(to right, var(--cms-color) ${percent}%, transparent ${percent}%)`;
  });
  ev.on("complete", () => {
    cms.console.show(t`File uploaded`);
    loadWidget("media"); // upload bypassed the widget, so reload it
  });
});

api.on("POST cms/node/:id/files", ({ params: { id } }) => {
  cms.cont(id).showWidget("media");
  loadWidget("media");
});
cms.cont.prototype.showWidget = function (what) {
  cms.cont.active = this.id;
  widgets.item(what).set(1);
  sidebar.set("settings");
  cms.Tree?.goTo(this.id);
};

// no drop targets on the page: don't offer modules
if (!document.querySelector("[qcms-edit][qcms-drop]")) findEl(el, "> .-sidebar > [itemid=add]").hidden = true;

for (const switc of root.querySelectorAll(".qgCMS_editmode_switch")) {
  on(switc, "mouseenter touchstart", () => el.classList.add("-open", "-sidebar-open"));
  // the page's one is for pointers only now: focus reaches the panel's, which slides the panel in
  if (!el.contains(switc)) Object.assign(switc, { tabIndex: -1, ariaHidden: "true" });
}

/* widgets */
/* update accordion-heads */
for (const [route, head] of [
  ["PUT cms/node/:id/access", "access.grp"],
  ["PUT cms/node/:id/access/groups/*", "access.grp"],
  ["PUT cms/node/:id/access/users/*", "access.usr"],
  ["PUT cms/node/:id/file/*", "media"],
  ["DELETE cms/node/:id/file/*", "media"],
  ["DELETE cms/node/:id/files/doubles", "media"],
  ["DELETE cms/node/:id/files/all", "media"],
  ["POST cms/node/:id/redirects", "urls"],
  ["DELETE cms/node/:id/redirects", "urls"],
]) api.on(route, () => loadWidget(head));
api.on("PATCH cms/node/:id", ({ input }) => { ("onlineStart" in input || "onlineEnd" in input) && loadWidget("access.time"); });

if (!globalThis.qino?.cms?.tourSeen) import("./intro.js").then(({ start }) => start());
