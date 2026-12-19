import { nodePanel } from "@qino/m/cms.backend/pub/js/node.mjs";
import { initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.ai.proxy", (el) => {
  const { node, refresh, alert: show } = nodePanel(el, ["list"]);

  const run = async (control, data) => {
    control.disabled = true;
    try {
      const { key } = await node.api.post(data);
      await refresh();
      if (key) await (await import("@qino/u2/js/dialog/dialog.js")).prompt(el.dataset.keep, key);
      return true;
    } catch (e) {
      await show(e?.message || String(e));
      await refresh().catch(() => {}); // a refused budget shows the real one again
    } finally {
      control.disabled = false;
    }
  };

  el.addEventListener("click", (event) => {
    const button = event.target.closest("button[type=button]");
    if (!button) return;
    if ("refresh" in button.dataset) return refresh().catch((e) => show(e?.message || String(e)));
    const { verb } = button.dataset;
    if (verb) run(button, { verb, client: button.closest("tr").dataset.client });
  });

  el.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.target;
    if (await run(form.querySelector("button"), { verb: "create", name: form.elements.name.value.trim() })) form.reset();
  });

  el.addEventListener("change", (event) => {
    const input = event.target.closest("tr[data-client] input");
    if (!input?.reportValidity()) return;
    const { client, user } = input.closest("tr").dataset;
    run(input, { verb: "set", client, user, [input.name]: input.valueAsNumber });
  });
});
