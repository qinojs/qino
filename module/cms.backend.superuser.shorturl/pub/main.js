import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.superuser.shorturl", (el) => {
  const nid = Number(cms.el.nid(el));
  const search = el.querySelector("[data-search]");
  let sort = "", dir = "desc", page = 1, timer;

  // the list keeps its own state (search, sort, page) — reload it, not the whole node; the pager
  // stays (and keeps the focus), the list tells it where it stands
  const reloadList = async (vars) => {
    await cms.reloadPart(nid, "list", { search: search.value, sort, dir, page, ...vars });
    const at = el.querySelector("[cms-part=list] [data-page]")?.dataset, pager = el.querySelector(".-pager");
    if (!at || !pager) return;
    pager.hidden = at.pages < 2;
    pager.querySelector("u2-pagination").setAttribute("total", at.pages);
    pager.querySelector("u2-pagination").setAttribute("current", at.page);
    pager.querySelector(".-total").textContent = at.total;
  };
  // a new search or sort order starts at the top again
  search.addEventListener("input", () => { clearTimeout(timer); page = 1; timer = setTimeout(reloadList, 250); });
  el.addEventListener("u2-pagination-change", (e) => { page = e.detail.page; reloadList(); });

  el.addEventListener("submit", (e) => {
    e.preventDefault();
    const form = e.target.closest("[data-create]");
    if (form) cms.reloadNode(nid, { create: Object.fromEntries(new FormData(form)) });
  });

  el.addEventListener("click", (e) => {
    const th = e.target.closest("[data-sort]");
    if (th) { sort = th.dataset.sort; dir = th.dataset.dir; page = 1; reloadList(); return; }

    const del = e.target.closest("[data-delete]");
    if (del) { e.preventDefault(); del.disabled = true; reloadList({ delete: del.dataset.delete }); }
  });
});
