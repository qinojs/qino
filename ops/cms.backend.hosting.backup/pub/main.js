import { nodePanel } from "@qino/m/cms.backend/pub/js/node.mjs";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.hosting.backup", (el) => {
  const { node, execute, refresh, alert: show } = nodePanel(el, ["overview"]);
  const box = () => el.querySelector("[cms-part=browser]");

  /** Show the files of a snapshot (or close the browser without `vars`). */
  const browse = async (vars) => {
    box().innerHTML = vars ? await node.html.part("browser").post({ vars }) : "";
    if (vars) box().scrollIntoView({ block: "nearest" });
  };

  /** The api dumps the file (step-up), the page then streams it once by its token. */
  const download = async (button, { id, name, path }) => {
    button.disabled = true;
    try {
      const { token } = await node.api.post({ verb: "dump", id, name, path, isDir: "dir" in button.dataset });
      const url = new URL(location.href);
      url.searchParams.set("download", token);
      location.href = url.href;
    } finally {
      button.disabled = false;
    }
  };

  const fail = (e) => show(e?.message || String(e));

  /** Start server-side `rclone authorize` and open the provider login URL in a new tab. */
  const authStart = async (button) => {
    const form = button.closest("form.-config");
    button.disabled = true;
    try {
      const { url } = await node.api.post({ verb: "authStart", type: form.elements.type.value });
      const step = form.querySelector(".-auth-step");
      step.querySelector("[data-auth-link]").href = url;
      step.hidden = false;
      form.elements.callbackUrl.value = "";
      window.open(url, "_blank", "noopener");
    } finally {
      button.disabled = false;
    }
  };

  /** Send the pasted localhost redirect URL to the waiting server-side `rclone authorize`. */
  const authFinish = async (button) => {
    const form = button.closest("form.-config");
    const callbackUrl = form.elements.callbackUrl.value.trim();
    if (!callbackUrl) return show("Paste the http://127.0.0.1:53682/?code=... URL first.");
    button.disabled = true;
    try {
      const { token } = await node.api.post({ verb: "authFinish", callbackUrl });
      form.elements.token.value = token;
      form.querySelector(".-auth-step").hidden = true;
      await show("Token received. Enter an encryption password and click Save & initialize.");
    } finally {
      button.disabled = false;
    }
  };

  el.addEventListener("change", (event) => {
    const select = event.target.closest("form.-config select[name=type]");
    if (select) {
      select.form.dataset.type = select.value;
      select.form.querySelector(".-auth-step").hidden = true;
    }
  });

  el.addEventListener("click", (event) => {
    const target = event.target;
    if (target.closest("[data-refresh]")) return refresh().catch(fail);
    if (target.closest("[data-close-browser]")) return browse();
    const button = target.closest("[data-browse], [data-download], [data-restore-selected], [data-auth-start], [data-auth-finish], [data-verb]");
    if (!button) return;
    if ("authStart" in button.dataset) return authStart(button).catch(fail);
    if ("authFinish" in button.dataset) return authFinish(button).catch(fail);
    const { verb, ...data } = button.dataset;
    if ("browse" in button.dataset) return browse({ id: data.id, name: data.name, path: data.path ?? "" }).catch(fail);
    if ("download" in button.dataset) return download(button, data).catch(fail);
    if ("restoreSelected" in button.dataset) {
      const paths = [...box().querySelectorAll("input[type=checkbox]:checked")].map((cb) => cb.value);
      return execute(button, { verb: "restore", id: data.id, name: data.name, paths });
    }
    execute(button, { verb, id: data.id, name: data.name });
  });

  el.addEventListener("submit", (event) => {
    const form = event.target.closest("form.-config");
    if (!form) return;
    event.preventDefault();
    const f = form.elements;
    execute(form.querySelector("button"), {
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
