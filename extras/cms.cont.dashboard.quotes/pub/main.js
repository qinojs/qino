import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

/** Prices move: render the tile anew every 30 seconds. */
const EVERY = 30_000;

initNode("cont.dashboard.quotes", (el, { signal }) => {
  const timer = setInterval(() => cms.reloadNode(el.getAttribute("qcms-id")), EVERY);
  signal.addEventListener("abort", () => clearInterval(timer));
});
