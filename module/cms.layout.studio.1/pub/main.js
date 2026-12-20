import { initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("layout.studio.1", (el, { signal } = {}) => {
  const menu = el.querySelector("#head-nav");
  if (!menu?.hidePopover) return;
  const close = () => menu.matches(":popover-open") && menu.hidePopover();
  menu.addEventListener("click", (e) => e.target.closest("a[href]") && close(), { signal });
  matchMedia("(width >= 52rem)").addEventListener("change", close, { signal }); // the list is back in the header
});
