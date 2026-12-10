import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

/** Refresh system metrics every 10 seconds while visible. */
const EVERY = 10_000;

initNode("cont.dashboard.system", (el, { signal }) => {
  const timer = setInterval(() => {
    if (!document.hidden) cms.reloadNode(el.getAttribute("qcms-id"));
  }, EVERY);
  signal.addEventListener("abort", () => clearInterval(timer));
});
