import { nodePanel } from "@qino/m/cms.backend/pub/js/node.mjs";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.hosting.backup", (el) => {
  const { node, execute, refresh, alert: show } = nodePanel(el, ["overview"]);
  let dialog = null; // { box, part, vars }
  let pollTimer = null;

  const fail = (e) => show(e?.message || String(e));
  const lock = async (button, fn) => {
    button.disabled = true;
    try { return await fn(); } finally { button.disabled = false; }
  };

  /** Poll overview every 2s while a backup is running; stops automatically when finished. */
  const watchRunning = () => {
    clearTimeout(pollTimer);
    if (!el.querySelector("[data-running]")) return;
    pollTimer = setTimeout(async () => {
      if (!el.isConnected) return;
      try {
        await refresh();
        if (dialog && !el.querySelector("[data-running]")) await openDialog(dialog.part, dialog.vars);
      } catch { /* ignore transient poll errors */ }
      watchRunning();
    }, 2000);
  };
  watchRunning();

  /** Load a part (`snapshots` or `browser`) inside one reusable u2 modal rooted in `el`. */
  const openDialog = async (part, vars) => {
    const load = async (box) => {
      box.innerHTML = "<p>…</p>";
      box.innerHTML = await node.html.part(part).post({ vars });
    };
    if (dialog) {
      dialog.part = part;
      dialog.vars = vars;
      return load(dialog.box);
    }
    const { modal } = await import("@qino/u2/js/dialog/dialog.js");
    await modal({
      body: "<div class=-dialog></div>",
      root: el,
      buttons: [{ title: "Close", value: null }],
      init: (element) => {
        const box = element.querySelector(".-dialog");
        dialog = { box, part, vars };
        load(box).catch(fail);
      },
    });
    dialog = null;
  };

  /** Run an API action, then refresh the open dialog too if one is showing. */
  const run = async (button, data) => {
    await execute(button, data);
    if (dialog) await openDialog(dialog.part, dialog.vars).catch(fail);
  };

  /** The api dumps the file (step-up), the page then streams it once by its token. */
  const download = (button, { id, name, path }) => lock(button, async () => {
    const { token } = await node.api.post({ verb: "dump", id, name, path, isDir: "dir" in button.dataset });
    const url = new URL(location.href);
    url.searchParams.set("download", token);
    location.href = url.href;
  });

  /** Start server-side `rclone authorize` and open the provider login URL in a new tab. */
  const authStart = (button) => lock(button, async () => {
    const form = button.closest("form.-config");
    const { url } = await node.api.post({ verb: "authStart", type: form.elements.type.value });
    const step = form.querySelector(".-auth-step");
    step.querySelector("[data-auth-link]").href = url;
    step.hidden = false;
    form.elements.callbackUrl.value = "";
    open(url, "_blank", "noopener");
  });

  /** Send the pasted localhost redirect URL to the waiting server-side `rclone authorize`. */
  const authFinish = (button) => {
    const form = button.closest("form.-config");
    const callbackUrl = form.elements.callbackUrl.value.trim();
    if (!callbackUrl) return show("Paste the http://127.0.0.1:53682/?code=... URL first.");
    return lock(button, async () => {
      const { token } = await node.api.post({ verb: "authFinish", callbackUrl });
      form.elements.token.value = token;
      form.querySelector(".-auth-step").hidden = true;
      await show("Token received. Enter an encryption password and click Save & initialize.");
    });
  };

  el.addEventListener("change", (event) => {
    const select = event.target.closest("form.-config select[name=type]");
    if (select) {
      select.form.dataset.type = select.value;
      select.form.querySelector(".-auth-step").hidden = true;
    }
    const field = event.target;
    const { database, daily } = field.dataset;
    const data = database ? { verb: "assign", database, name: field.value }
      : daily ? { verb: "schedule", name: daily, daily: field.checked }
      : null;
    // refresh after a failure too: the field shows what is stored
    if (data) lock(field, () => node.api.post(data)).catch(fail).then(refresh).catch(fail);
  });

  el.addEventListener("click", (event) => {
    const target = event.target;
    const refreshBtn = target.closest("[data-refresh]");
    if (refreshBtn) {
      return lock(refreshBtn, async () => {
        el.querySelector("[cms-part=overview]").innerHTML = await node.html.part("overview").post({ vars: { refresh: "1" } });
        watchRunning();
      }).catch(fail);
    }
    const button = target.closest("[data-snapshots], [data-browse], [data-download], [data-restore-selected], [data-auth-start], [data-auth-finish], [data-verb]");
    if (!button) return;
    if ("authStart" in button.dataset) return authStart(button).catch(fail);
    if ("authFinish" in button.dataset) return authFinish(button).catch(fail);
    if ("snapshots" in button.dataset) return openDialog("snapshots", { name: button.dataset.snapshots }).catch(fail);
    const { verb, ...data } = button.dataset;
    if ("browse" in button.dataset) return openDialog("browser", { id: data.id, name: data.name, path: data.path ?? "" }).catch(fail);
    if ("download" in button.dataset) return download(button, data).catch(fail);
    if ("restoreSelected" in button.dataset) {
      const paths = [...(dialog?.box ?? el).querySelectorAll("input[type=checkbox]:checked")].map((cb) => cb.value);
      return run(button, { verb: "restore", id: data.id, name: data.name, paths });
    }
    if (verb === "backup") {
      return lock(button, async () => {
        await node.api.post({ verb, name: data.name });
        await refresh();
        if (dialog) await openDialog(dialog.part, dialog.vars);
        watchRunning();
      }).catch(fail);
    }
    run(button, { verb, id: data.id, name: data.name });
  });

  el.addEventListener("submit", (event) => {
    const form = event.target.closest("form.-config");
    if (!form) return;
    event.preventDefault();
    const f = form.elements;
    execute(form.querySelector("button:not([type=button])"), {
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
    });
  });
});
