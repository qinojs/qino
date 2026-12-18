import { api } from "@qino/pub/api.js";
import { t } from "@qino/pub/t.js";
import { alert } from "@qino/u2/js/dialog/dialog.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.cms.tree.search_console", (el) => {
  const nid = Number(cms.el.nid(el));
  const node = api.cms.node(nid);

  el.addEventListener("click", async (event) => {
    const btn = event.target.closest("button");
    if (!btn) return;

    if (btn.hasAttribute("data-sync")) {
      const status = el.querySelector("[data-status]");
      if (status) status.textContent = "…";
      btn.disabled = true;
      try {
        const res = await node.api.post({ sync: true });
        if (status) status.textContent = await t`Synced`;
        if (res) await cms.reloadNode(nid);
      } catch (e) {
        if (status) status.textContent = "";
        btn.disabled = false;
        await alert(e.message);
      }
      return;
    }

    if (btn.dataset.inspect) {
      btn.disabled = true;
      try {
        const r = await node.api.post({ inspect: btn.dataset.inspect });
        const lines = [
          `URL: ${r.url}`,
          `Verdict: ${r.verdict}${r.coverageState ? ` (${r.coverageState})` : ""}`,
          ...(r.indexingState ? [`Indexing: ${r.indexingState}`] : []),
          ...(r.lastCrawlTime ? [`Last crawl: ${r.lastCrawlTime.slice(0, 16).replace("T", " ")} UTC`] : []),
          ...(r.crawledAs ? [`Crawled as: ${r.crawledAs}`] : []),
          ...(r.googleCanonical ? [`Google canonical: ${r.googleCanonical}`] : []),
        ];
        await alert(lines.join("\n"));
      } catch (e) {
        await alert(e.message);
      } finally {
        btn.disabled = false;
      }
    }
  });
});
