import { html } from "@qino/pub/html.js";
import { nodePanel } from "@qino/m/cms.backend/pub/js/node.mjs";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.hosting.backup", (el) => {
  const { node, refresh, alert: show } = nodePanel(el, ["overview"]);
  let busy = false;
  let browsing = null; // { id, name, root, path }

  const run = async (control, data, done = () => refresh()) => {
    if (busy) return;
    busy = true;
    if (control) control.disabled = true;
    try {
      await done(await node.api.post(data));
    } catch (e) {
      await show(e?.message || String(e));
    } finally {
      busy = false;
      if (control) control.disabled = false;
    }
  };

  const downloadUrl = (id, name, path, isDir) => {
    const url = new URL(location.href);
    url.searchParams.set("hostingBackup_download", id);
    url.searchParams.set("hostingBackup_name", name);
    url.searchParams.set("hostingBackup_path", path);
    url.searchParams.set("hostingBackup_dir", isDir ? "1" : "0");
    return url.pathname + url.search;
  };

  /** Open or navigate the snapshot file browser for selective restore and download. */
  const openBrowser = async (id, name, path = "") => {
    const box = el.querySelector(".-browser");
    if (!box) return;
    box.hidden = false;
    box.innerHTML = `<p>Loading…</p>`;
    try {
      const res = await node.api.post({ verb: "ls", id, name, path: path || undefined });
      browsing = { id, name, root: res.root, path: res.path };
      const rel = res.path === res.root ? "/" : res.path.slice(res.root.length);
      const parent = res.path !== res.root ? res.path.slice(0, res.path.lastIndexOf("/")) : "";
      box.innerHTML = String(html`
        <div class=-head>
          <span><b>${name}</b> <code>${id.slice(0, 8)}</code> <code>${rel}</code></span>
          <span class=-actions>
            ${parent ? html`<button type=button data-browse data-id="${id}" data-name="${name}" data-path="${parent}">..</button>` : ""}
            <a class=u2-btn href="${downloadUrl(id, name, res.path, true)}">Download folder (.tar)</a>
            <button type=button data-restore-selected>Restore selected</button>
            <button type=button data-close-browser>Close</button>
          </span>
        </div>
        <u2-table><table class=u2-table>
          <thead><tr>
            <th>
            <th>Name
            <th class=-num>Size
            <th>
          <tbody>${res.entries.map((entry) => html`<tr>
            <td><input type=checkbox value="${entry.path}">
            <td>${entry.type === "dir"
              ? html`<button type=button class=u2-unstyle data-browse data-id="${id}" data-name="${name}" data-path="${entry.path}">📁 ${entry.name}/</button>`
              : entry.name}
            <td class=-num>${entry.type === "dir" ? "–" : html`<u2-bytes>${entry.size}</u2-bytes>`}
            <td class=-actions><a href="${downloadUrl(id, name, entry.path, entry.type === "dir")}">Download</a>`)}
        </table></u2-table>`);
    } catch (e) {
      box.hidden = true;
      await show(e?.message || String(e));
    }
  };

  el.addEventListener("change", (event) => {
    const select = event.target.closest("form.-config select[name=type]");
    if (select) select.form.dataset.type = select.value;
  });

  el.addEventListener("click", async (event) => {
    if (event.target.closest("[data-refresh]")) return refresh().catch((e) => show(e?.message || String(e)));
    if (event.target.closest("[data-close-browser]")) {
      const box = el.querySelector(".-browser");
      if (box) box.hidden = true;
      browsing = null;
      return;
    }
    const browse = event.target.closest("[data-browse]");
    if (browse) {
      const { id, name, path = "" } = browse.dataset;
      return openBrowser(id, name, path);
    }
    const restoreSel = event.target.closest("[data-restore-selected]");
    if (restoreSel && browsing) {
      const paths = [...el.querySelectorAll(".-browser input[type=checkbox]:checked")].map((cb) => cb.value);
      if (!paths.length) return show("Select at least one file or folder first.");
      const { confirm } = await import("@qino/u2/js/dialog/dialog.js");
      if (!await confirm(`Restore ${paths.length} selected item(s) into ${browsing.name}? Current files will be archived first.`)) return;
      return run(restoreSel, { verb: "restore", id: browsing.id, name: browsing.name, paths }, async (res) => {
        await refresh();
        await show(`Restored ${res.paths.length} item(s). Previous state archived at:\n${res.safety}`);
      });
    }
    const button = event.target.closest("[data-verb]");
    if (!button) return;
    const { verb, name, id } = button.dataset;
    if (verb === "backup") {
      run(button, { verb, name }, async (res) => {
        await refresh();
        const ok = (res.results ?? []).map((r) => `${r.name}: ${r.snapshotId.slice(0, 8)} (${r.filesTotal} files)`).join("\n");
        const err = (res.errors ?? []).map((e) => `${e.name}: ${e.error}`).join("\n");
        await show([ok, err].filter(Boolean).join("\n\n") || "Done.");
      });
    } else if (verb === "restore") {
      run(button, { verb, id, name }, async (res) => {
        await refresh();
        await show(`Restored ${res.name}. Previous state archived at:\n${res.safety}`);
      });
    } else if (verb === "check" || verb === "forget") {
      run(button, { verb, id }, async (res) => {
        await refresh();
        await show(res.log || "OK");
      });
    }
  });

  el.addEventListener("submit", (event) => {
    const form = event.target.closest("form.-config");
    if (!form) return;
    event.preventDefault();
    const f = form.elements;
    const data = {
      verb: "configure",
      type: f.type.value,
      path: f.path.value.trim(),
      host: f.host.value.trim(),
      port: Number(f.port.value) || 21,
      user: f.user.value.trim(),
      pass: f.pass.value,
      token: f.token.value.trim(),
      driveType: f.driveType.value,
      repo: f.repo.value.trim(),
      rcloneConfig: f.rcloneConfig.value.trim(),
      password: f.password.value,
      keepDaily: Number(f.keepDaily.value) || 7,
      keepWeekly: Number(f.keepWeekly.value) || 4,
      keepMonthly: Number(f.keepMonthly.value) || 6,
    };
    run(form.querySelector("button"), data, async (res) => {
      await refresh();
      await show(`${res.repo}${res.initialized ? "\nRepository initialized." : "\nConnected to existing repository."}`);
    });
  });
});
