import { api } from "@qino/pub/api.js";
import { t } from "@qino/pub/t.js";
import { alert, confirm } from "@qino/u2/js/dialog/dialog.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

const WELL_KNOWN_NAMES = new Set([
  "security.txt",
  "atproto-did",
  "apple-developer-merchantid-domain-association",
  "brave-rewards-verification.txt",
  "gpc.json",
  "mta-sts.txt",
  "assetlinks.json",
  "apple-app-site-association",
]);

initNode("backend.cms.seo", (el) => {
  const nid = Number(cms.el.nid(el));
  const node = api.cms.node(nid);
  const timers = new WeakMap();

  const statusOf = (target) => target.closest(".u2-card")?.querySelector("[data-status]");

  const run = async (target, payload) => {
    const status = statusOf(target);
    if (status) status.textContent = "…";
    try {
      const res = await node.api.post(payload);
      if (status) status.textContent = await t`Saved`;
      return res;
    } catch (e) {
      if (status) status.textContent = "";
      await alert(e.message);
    }
  };

  const syncTitlePreview = () => {
    const preview = el.querySelector("[data-title-preview]");
    if (!preview) return;
    const prefix = el.querySelector("[data-scalar=titlePrefix]")?.value ?? "";
    const suffix = el.querySelector("[data-scalar=titleSuffix]")?.value ?? "";
    const sample = preview.dataset.sample || "Example page";
    const label = preview.textContent.split(":")[0] || "Preview";
    preview.textContent = `${label}: ${prefix}${sample}${suffix}`;
  };

  const saveField = async (input) => {
    if (input.dataset.scalar) {
      const val = input.type === "checkbox" ? input.checked : input.value;
      const res = await run(input, { save: { [input.dataset.scalar]: val } });
      if (res && input.dataset.scalar === "indexnow") {
        const ping = el.querySelector("[data-ping-indexnow]");
        if (ping) ping.disabled = !String(val).trim();
      }
      if (res && input.dataset.scalar === "blockIndexing") {
        await cms.reloadNode(nid);
      } else if (res && input.dataset.scalar === "robots") {
        await cms.reloadPart(nid, "robotsPreview");
      }
      return;
    }
    if (input.dataset.meta) {
      const res = await run(input, { meta: { [input.dataset.meta]: input.value } });
      if (res?.meta) {
        const val = res.meta[input.dataset.meta] ?? "";
        input.value = val;
        input.closest("tr")?.toggleAttribute("data-active", !!val);
      }
      return;
    }
    if (input.dataset.service) {
      const res = await run(input, { service: { [input.dataset.service]: input.value } });
      if (res?.services) {
        const val = res.services[input.dataset.service] ?? "";
        input.value = val;
        if (!val) await cms.reloadPart(nid, "serviceList");
      }
    }
  };

  el.addEventListener("input", (event) => {
    const input = event.target;
    if (input.dataset?.scalar === "titlePrefix" || input.dataset?.scalar === "titleSuffix") syncTitlePreview();
    if (input.name === "path" && input.closest("[data-add-file]")) {
      const form = input.closest("form");
      const name = input.value.trim().replace(/^\/+/, "");
      if (/^google[a-f0-9]{8,}\.html$/i.test(name) && !form.elements.content.value.trim()) {
        form.elements.content.value = `google-site-verification: ${name}`;
      }
      return;
    }
    if (!input.dataset?.scalar && !input.dataset?.meta && !input.dataset?.service) return;
    if (input.type === "checkbox") return;
    clearTimeout(timers.get(input));
    timers.set(input, setTimeout(() => saveField(input), 500));
  });

  el.addEventListener("change", async (event) => {
    const target = event.target;
    if (target.matches("[data-meta-preset]")) {
      const form = target.closest("form");
      const isCustom = target.value === "__custom__";
      form.elements.key.hidden = !isCustom;
      form.elements.key.required = isCustom;
      const opt = target.selectedOptions[0];
      if (opt?.dataset.placeholder) form.elements.value.placeholder = opt.dataset.placeholder;
      (isCustom ? form.elements.key : form.elements.value).focus();
      return;
    }
    if (target.matches("[data-service-select]")) {
      const form = target.closest("form");
      const opt = target.selectedOptions[0];
      if (opt?.dataset.placeholder) form.elements.value.placeholder = opt.dataset.placeholder;
      form.elements.value.focus();
      return;
    }
    if (target.matches("[data-file-preset]")) {
      const opt = target.selectedOptions[0];
      const form = target.closest("form");
      if (opt?.value && form) {
        form.elements.path.value = opt.value;
        form.elements.content.value = opt.dataset.template ?? "";
        form.elements.content.focus();
      }
      return;
    }
    if (target.matches("[data-file-upload]")) {
      const file = target.files?.[0];
      const form = target.closest("form");
      if (file && form) {
        const name = WELL_KNOWN_NAMES.has(file.name) ? `.well-known/${file.name}` : file.name;
        form.elements.path.value = name;
        form.elements.content.value = await file.text();
        target.value = "";
      }
      return;
    }
    if (!target.dataset?.scalar && !target.dataset?.meta && !target.dataset?.service) return;
    clearTimeout(timers.get(target));
    await saveField(target);
  });

  el.addEventListener("submit", async (event) => {
    const form = event.target;
    if (form.matches("[data-quick-paste]")) {
      event.preventDefault();
      const snippet = form.elements.snippet.value.trim();
      if (!snippet) return;
      const res = await run(form, { quickPaste: snippet });
      if (res?.detected) {
        await alert(`✓ ${res.detected.label}`);
        await cms.reloadNode(nid);
      }
      return;
    }
    if (form.matches("[data-add-meta]")) {
      event.preventDefault();
      const preset = form.elements.preset.value;
      const key = (preset === "__custom__" ? form.elements.key.value : preset).trim();
      if (!key) return;
      const value = form.elements.value.value;
      if (await run(form, { meta: { [key]: value } })) {
        form.reset();
        form.elements.key.hidden = true;
        form.elements.key.required = false;
        await cms.reloadPart(nid, "metaList");
      }
      return;
    }
    if (form.matches("[data-add-service]")) {
      event.preventDefault();
      const id = form.elements.id.value;
      const value = form.elements.value.value;
      if (!id) return;
      if (await run(form, { service: { [id]: value } })) {
        form.reset();
        await cms.reloadPart(nid, "serviceList");
      }
      return;
    }
    if (form.matches("[data-gsc-form]")) {
      event.preventDefault();
      const account = form.elements.account.value;
      const property = form.elements.property.value.trim();
      const days = Number(form.elements.days.value) || 28;
      if (await run(form, { gscSave: { account, property, days } })) {
        const sync = form.querySelector("[data-gsc-sync]");
        if (sync) sync.disabled = !property;
      }
      return;
    }
    if (form.matches("[data-bing-form]")) {
      event.preventDefault();
      const apiKey = form.elements.apiKey.value.trim();
      const siteUrl = form.elements.siteUrl.value.trim();
      if (await run(form, { bingSave: { ...(apiKey && { apiKey }), siteUrl } })) {
        if (apiKey) {
          form.dataset.hasKey = "1";
          form.elements.apiKey.value = "";
          form.elements.apiKey.placeholder = await t`Saved (enter new key to replace)`;
        }
        const ready = !!siteUrl && form.dataset.hasKey === "1";
        for (const b of form.querySelectorAll("[data-bing-sync], [data-bing-sitemap]")) b.disabled = !ready;
      }
      return;
    }
    if (form.matches("[data-add-file]")) {
      event.preventDefault();
      const path = form.elements.path.value.trim();
      const content = form.elements.content.value;
      if (await run(form, { file: { path, content } })) {
        form.reset();
        await cms.reloadPart(nid, "files");
      }
    }
  });

  el.addEventListener("click", async (event) => {
    const btn = event.target.closest("button");
    if (!btn) return;

    if (btn.hasAttribute("data-gsc-load")) {
      const form = btn.closest("form");
      const account = form?.elements.account?.value || true;
      const res = await run(btn, { gscProperties: account });
      const props = res?.properties ?? [];
      const list = form?.querySelector("#gsc-properties");
      const picker = form?.querySelector("[data-gsc-picker]");
      if (list) {
        list.replaceChildren(...props.map((p) => {
          const opt = document.createElement("option");
          opt.value = p.siteUrl;
          opt.label = p.permissionLevel;
          return opt;
        }));
      }
      if (form && props.length) {
        // Auto-select matching property for current host if the field is empty
        const host = location.hostname.replace(/^www\./, "");
        const match = props.find((p) => p.siteUrl === `sc-domain:${host}` || p.siteUrl.includes(`://${location.hostname}/`) || p.siteUrl.includes(`://${host}/`));
        if (!form.elements.property.value && (match || props.length === 1)) {
          form.elements.property.value = (match ?? props[0]).siteUrl;
          const sync = form.querySelector("[data-gsc-sync]");
          if (sync) sync.disabled = false;
        }
        // Show a visible select so users immediately see all loaded properties
        if (picker) {
          const sel = document.createElement("select");
          sel.style.marginTop = ".4rem";
          sel.style.width = "100%";
          const head = document.createElement("option");
          head.value = "";
          head.textContent = `${props.length} properties loaded — choose…`;
          sel.append(head);
          for (const p of props) {
            const opt = document.createElement("option");
            opt.value = p.siteUrl;
            opt.textContent = `${p.siteUrl} (${p.permissionLevel})`;
            if (p.siteUrl === form.elements.property.value) opt.selected = true;
            sel.append(opt);
          }
          sel.addEventListener("change", () => {
            if (!sel.value) return;
            form.elements.property.value = sel.value;
            const sync = form.querySelector("[data-gsc-sync]");
            if (sync) sync.disabled = false;
          });
          picker.replaceChildren(sel);
          picker.hidden = false;
        }
      } else if (form) {
        await alert("No Search Console properties found in this Google account.");
      }
      return;
    }

    if (btn.hasAttribute("data-gsc-sync")) {
      const form = btn.closest("form");
      const property = form?.elements.property?.value.trim();
      if (property) {
        await run(btn, { gscSave: { account: form.elements.account.value, property, days: Number(form.elements.days.value) || 28 } });
      }
      const res = await run(btn, { gscSync: true });
      if (res) {
        await alert(`Google Search Console: ${res.synced} pages synced (${res.days} d).`);
        await cms.reloadNode(nid);
      }
      return;
    }

    if (btn.hasAttribute("data-bing-sync")) {
      const form = btn.closest("form");
      const apiKey = form?.elements.apiKey?.value.trim();
      const siteUrl = form?.elements.siteUrl?.value.trim();
      if (siteUrl || apiKey) {
        await run(btn, { bingSave: { ...(apiKey && { apiKey }), ...(siteUrl && { siteUrl }) } });
      }
      const res = await run(btn, { bingSync: true });
      if (res) {
        await alert(`Bing Webmaster: ${res.synced} pages synced.`);
        await cms.reloadNode(nid);
      }
      return;
    }

    if (btn.hasAttribute("data-bing-sitemap")) {
      const res = await run(btn, { bingSubmitSitemap: true });
      if (res?.ok) await alert(`Bing Webmaster: Sitemap submitted (${res.feedUrl}).`);
      return;
    }

    if (btn.hasAttribute("data-verify-live")) {
      const res = await run(btn, { verifyLive: true });
      if (res) {
        const lines = [
          `robots.txt: ${res.robots.ok ? "✓" : "✕"} (HTTP ${res.robots.status})`,
          `sitemap.xml: ${res.sitemap.ok ? "✓" : "✕"} (${res.sitemap.urls} URLs)`,
          `llms.txt: ${res.llms.ok ? "✓" : "—"} (HTTP ${res.llms.status})`,
          ...(res.indexnow ? [`IndexNow (${res.indexnow.key}.txt): ${res.indexnow.ok ? "✓" : "✕"}`] : []),
          ...res.files.map((f) => `${f.path}: ${f.ok ? "✓" : "✕"} (HTTP ${f.status})`),
          ...(res.blockIndexing ? ["⚠ Staging mode: indexing is blocked"] : []),
          ...(!res.blockIndexing && res.robotsBlocked ? ["⚠ robots.txt currently blocks all crawlers (Disallow: /)"] : []),
          ...(!res.coreUrl ? ["ℹ core.url is not set yet"] : []),
        ];
        await alert(lines.join("\n"));
      }
      return;
    }

    if (btn.hasAttribute("data-upload-trigger")) {
      btn.closest("form")?.querySelector("[data-file-upload]")?.click();
      return;
    }

    if (btn.dataset.copyUrl) {
      const full = new URL(btn.dataset.copyUrl, location.origin).href;
      await navigator.clipboard?.writeText(full);
      const status = statusOf(btn);
      if (status) status.textContent = await t`Copied`;
      return;
    }

    if (btn.dataset.appendRobots) {
      const area = el.querySelector("[data-scalar=robots]");
      if (!area) return;
      const blocks = btn.dataset.appendRobots.split("\n\n").filter(Boolean);
      let cur = area.value.trim();
      for (const block of blocks) {
        const agent = block.split("\n")[0];
        if (!cur.includes(agent)) cur = cur ? `${cur}\n\n${block}` : block;
      }
      area.value = cur;
      await saveField(area);
      return;
    }

    if (btn.hasAttribute("data-generate-llms")) {
      const res = await run(btn, { generateLlms: true });
      if (res?.llms) {
        const area = el.querySelector("[data-scalar=llms]");
        if (area) area.value = res.llms;
      }
      return;
    }

    if (btn.hasAttribute("data-generate-indexnow")) {
      const res = await run(btn, { generateIndexNow: true });
      if (res?.key) await cms.reloadNode(nid);
      return;
    }

    if (btn.hasAttribute("data-ping-indexnow")) {
      const res = await run(btn, { pingIndexNow: true });
      if (res) await alert(res.ok ? `IndexNow: ${res.count} URLs submitted (HTTP ${res.status}).` : `IndexNow failed (HTTP ${res.status}).`);
      return;
    }

    if (btn.dataset.editFile) {
      const form = el.querySelector("[data-add-file]");
      if (!form) return;
      form.elements.path.value = btn.dataset.editFile;
      form.elements.content.value = btn.dataset.content ?? "";
      form.elements.content.focus();
      return;
    }

    if (btn.dataset.deleteFile) {
      const path = btn.dataset.deleteFile;
      if (!await confirm(await t`Delete ${path}?`)) return;
      if (await run(btn, { deleteFile: path })) await cms.reloadPart(nid, "files");
      return;
    }

    if (btn.dataset.deleteMeta) {
      const key = btn.dataset.deleteMeta;
      if (!await confirm(await t`Delete ${key}?`)) return;
      if (await run(btn, { deleteMeta: key })) await cms.reloadPart(nid, "metaList");
      return;
    }

    if (btn.dataset.deleteService) {
      const id = btn.dataset.deleteService;
      if (!await confirm(await t`Delete ${id}?`)) return;
      if (await run(btn, { service: { [id]: "" } })) await cms.reloadPart(nid, "serviceList");
    }
  });
});
