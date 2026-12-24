import { nodePanel } from "@qino/m/cms.backend/pub/js/node.mjs";
import { t as tAll } from "@qino/pub/t.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

const t = tAll.in("cms.backend.cms.seo.ranking");

initNode("backend.cms.seo.ranking", (el) => {
  const nid = Number(cms.el.nid(el));
  const { node, alert } = nodePanel(el);

  el.addEventListener("click", async (event) => {
    const toggle = event.target.closest("[data-toggle-id]");
    if (toggle) {
      event.preventDefault();
      await cms.reloadPart(nid, "list", {
        toggleOpen: toggle.dataset.toggleId,
        value: toggle.dataset.toggleValue,
        source: el.dataset.activeSource || "all",
      });
      return;
    }

    const btn = event.target.closest("button");
    if (!btn) return;

    if (btn.dataset.switchSource) {
      const source = btn.dataset.switchSource;
      const url = new URL(location.href);
      if (source === "all") url.searchParams.delete("source");
      else url.searchParams.set("source", source);
      history.replaceState(null, "", url);
      await cms.reloadNode(nid, { source });
      return;
    }

    if (btn.dataset.sync) {
      const status = el.querySelector("[data-status]");
      if (status) status.textContent = "…";
      btn.disabled = true;
      try {
        const res = await node.api.post({ sync: btn.dataset.sync });
        if (status) status.textContent = await t`Synced`;
        if (res?.errors?.length) await alert(res.errors.join("\n"));
        await cms.reloadNode(nid, { source: el.dataset.activeSource || "all" });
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
        const r = await node.api.post({ inspect: btn.dataset.inspect, source: btn.dataset.source || "all" });
        const lines = [
          `URL: ${r.url}`,
          `Verdict: ${r.verdict}${r.coverageState ? ` (${r.coverageState})` : ""}`,
          ...(r.indexingState ? [`Indexing: ${r.indexingState}`] : []),
          ...(r.lastCrawlTime ? [`Last crawl: ${r.lastCrawlTime.slice(0, 16).replace("T", " ")}`] : []),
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
