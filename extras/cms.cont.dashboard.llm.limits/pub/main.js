import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

/** Limits change while the tools work: render the tile anew every 30 seconds. */
const EVERY = 30_000;

initNode("cont.dashboard.llm.limits", (el, { signal }) => {
  const timer = setInterval(() => document.hidden || cms.reloadNode(cms.el.nid(el)), EVERY);
  signal.addEventListener("abort", () => clearInterval(timer));
});
