import { initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("layout.studio.1", (el, { signal } = {}) => {
  if (location.hash === "#studio-setup" && globalThis.qino?.cms?.editmode) setup();
  const title = el.matches(".-fit") && el.querySelector('#content > [qcms-mod="cont.flexible"] > section:first-child h1');
  // Never put a measurement wrapper into the rich text that the CMS saves.
  if (title && !title.closest("[contenteditable]") && !title.querySelector("u2-textfit")) {
    const fit = document.createElement("u2-textfit");
    fit.append(...title.childNodes);
    title.append(fit);
  }
  const menu = el.querySelector("#head-nav");
  if (!menu?.hidePopover) return;
  const close = () => menu.matches(":popover-open") && menu.hidePopover();
  menu.addEventListener("click", (e) => e.target.closest("a[href]") && close(), { signal });
  matchMedia("(width >= 52rem)").addEventListener("change", close, { signal }); // the list is back in the header
});

/** An address may open the setup bar, for a first visit. The tour of the CMS waits until it is closed. */
async function setup() {
  const state = globalThis.qino.cms, { tourSeen } = state;
  state.tourSeen = true;
  if (document.readyState !== "complete") await new Promise((done) => addEventListener("load", done, { once: true })); // the panel is there
  const { open } = await import("./setup.js");
  const bar = await open(state.nodeId, { fresh: true });
  const tour = () => tourSeen || import("@qino/m/cms.frontend/pub/panel/intro.js").then(({ start }) => start());
  if (!bar) return tour();
  bar.addEventListener("close", () => {
    history.replaceState(history.state, "", location.pathname + location.search); // a reload does not open it again
    tour();
  }, { once: true });
}
