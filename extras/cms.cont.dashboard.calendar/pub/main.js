import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

/** Render the tile anew every minute: the next appointment moves up as time passes. */
const EVERY = 60_000;

initNode("cont.dashboard.calendar", (el, { signal }) => {
  const timer = setInterval(() => cms.reloadNode(el.getAttribute("qcms-id")), EVERY);
  signal.addEventListener("abort", () => clearInterval(timer));
});
