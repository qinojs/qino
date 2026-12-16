import { nodePanel } from "@qino/m/cms.backend/pub/js/node.mjs";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.hosting", (el) => {
  const { node, refresh, alert: show } = nodePanel(el, ["list", "updates"]);
  let busy = false;

  /** One call at a time; the list follows what it changed. */
  const run = async (control, data, done = () => refresh()) => {
    if (busy) return;
    busy = true;
    control.disabled = true;
    try {
      await done(await node.api.post(data));
    } catch (e) {
      await show(e?.message || String(e));
    } finally {
      busy = false;
      control.disabled = false;
    }
  };

  el.addEventListener("click", (event) => {
    const again = event.target.closest("[data-refresh]");
    if (again) {
      again.disabled = true;
      const load = async (part, html) => el.querySelector(`[cms-part=${part}]`).innerHTML = await html;
      return Promise.all([
        load("list", node.html.part("list").post({ vars: { refresh: "1" } })),
        load("updates", node.html.part("updates").get()),
      ])
        .catch((e) => show(e?.message || String(e)))
        .finally(() => again.disabled = false);
    }
    const button = event.target.closest("[data-verb]");
    if (!button) return;
    const { verb, name } = button.dataset;
    if (verb === "log" || verb === "upgrade") run(button, { verb, name }, async (res) => {
      if (verb === "upgrade") await refresh();
      await show(res.log);
    });
    else if (verb === "delete") run(button, { verb, name }, async (res) => {
      await refresh();
      await show(`${res.archive}${res.stillServed.length ? `\n\nStill in Caddy: ${res.stillServed.join(", ")}` : ""}`);
    });
    else run(button, { verb, name });
  });

  el.addEventListener("submit", (event) => {
    const form = event.target.closest("form.-create");
    if (!form) return;
    event.preventDefault();
    const data = { verb: "create", domain: form.elements.domain.value.trim(), template: form.elements.template.value };
    run(form.querySelector("button"), data, async (res) => {
      await refresh();
      await show(`${res.name} :${res.port}`);
    });
  });
});
