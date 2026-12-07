import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

/** New mail should show soon: render the tile anew every minute. */
const EVERY = 60_000;

initNode("cont.dashboard.mail", (el, { signal }) => {
  const timer = setInterval(() => cms.reloadNode(el.getAttribute("qcms-id")), EVERY);
  signal.addEventListener("abort", () => clearInterval(timer));
});
