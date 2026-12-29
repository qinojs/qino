import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

/** Render the tile anew every minute: the next appointment moves up as time passes. */
const EVERY = 60_000;

initNode("cont.dashboard.calendar", (el, { signal }) => {
  const timer = setInterval(() => document.hidden || cms.reloadNode(cms.el.nid(el)), EVERY);
  signal.addEventListener("abort", () => clearInterval(timer));
});
