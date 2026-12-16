import { api } from "@qino/pub/api.js";
import { t } from "@qino/pub/t.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.config.translate", (el) => {
  const nid = cms.el.nid(el);
  const node = api.cms.node(nid);
  const $ = (selector) => el.querySelector(selector);
  const search = $("[data-search]"), namespace = $("[data-namespace]");
  const pager = $("u2-pagination");
  let order = "missing", dir = "desc", page = 1, debTimer;

  const showMissing = (count) => $("[data-missing-count]").textContent = count;

  // the toolbar and the pager stay (and keep the focus), the table tells them where it stands
  const showState = () => {
    const at = $("[cms-part=table] > table").dataset;
    page = Number(at.page);
    pager.hidden = at.pages < 2;
    pager.setAttribute("total", at.pages);
    pager.setAttribute("current", at.page);
    $("[data-total]").textContent = at.total;
    $("span[data-counting]").hidden = at.counting !== "1";
    showMissing(at.missing);
  };
  showState();

  const reloadTable = () =>
    cms.reloadPart(nid, "table", { search: search.value, ns: namespace.value, order, dir, page }).then(showState);
  // another filter or sort order starts at the top again
  const firstPage = () => { page = 1; return reloadTable(); };

  // above and below the table: one of them is in sight
  const showStatus = (text) => { for (const out of el.querySelectorAll("[data-status]")) out.textContent = text; };

  // what became of an action; a failure stays until the next one
  const run = async (vars, done) => {
    showStatus("…");
    try {
      const res = await node.api.post({ ns: namespace.value, ...vars });
      if (res === false) throw new Error(await t`Failed`);
      await done?.(res);
      showStatus(await (res?.translated !== undefined ? t`${res.translated} translations added`
        : "delete_entry" in vars || "delete_not_used" in vars ? t`Deleted` : t`Saved.`));
      return true;
    } catch (e) {
      showStatus(e?.message || String(e));
    }
  };

  search.addEventListener("input", () => { clearTimeout(debTimer); debTimer = setTimeout(firstPage, 400); });
  el.addEventListener("u2-pagination-change", (e) => { page = e.detail.page; reloadTable(); });

  el.addEventListener("click", async (e) => {
    const th = e.target.closest("[data-sort]");
    if (th) { order = th.dataset.sort; dir = th.dataset.dir; firstPage(); return; }

    const button = e.target.closest("[data-action]");
    if (!button) return;
    e.preventDefault();
    const { action } = button.dataset, row = button.closest("tr")?.dataset;
    button.disabled = true;
    await run({ [action]: row ? { hash: row.hash, ns: row.ns } : 1 });
    await reloadTable().finally(() => { button.disabled = false; }); // after a failure too: a part may be done
  });

  el.addEventListener("change", async ({ target }) => {
    if (target === namespace) { firstPage(); return; }
    if (target.matches("[data-counter]")) {
      if (!await run({ toggle_counter: +target.checked }, reloadTable)) target.checked = !target.checked;
      return;
    }
    if (!target.matches("[data-lang]")) return;
    const { hash, ns } = target.closest("tr").dataset;
    const saved = await run({ save_lang: { hash, ns, lang: target.dataset.lang, value: target.value } }, (res) => showMissing(res.missing));
    target.setCustomValidity(saved ? "" : $("[data-status]").textContent);
  });
});
