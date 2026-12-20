import { nodePanel } from "@qino/m/cms.backend/pub/js/node.mjs";
import { initNode } from "@qino/m/cms/pub/js/cms.js";
import "@qino/m/core/pub/js/SettingsEditor.mjs";

initNode("backend.sites", (el) => {
  const { node, refresh, alert: show } = nodePanel(el, ["list"]);

  const run = async (control, data, done) => {
    control.disabled = true;
    try {
      const res = await node.api.post(data);
      await (done ?? refresh)(res);
    } catch (e) {
      await show(e?.message || String(e));
      if (!done) await refresh().catch(() => {}); // a refused limit shows the real one again
    } finally {
      control.disabled = false;
    }
  };

  el.addEventListener("click", async (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if ("refresh" in button.dataset) return refresh().catch((e) => show(e?.message || String(e)));
    const { verb, locked, ask } = button.dataset;
    if (!verb) return;
    const { name } = button.closest("tr").dataset;
    if (verb === "set") return run(button, { verb, name, locked: locked === "true" });
    if (verb === "remove") return run(button, { verb, name });
    if (verb === "enter") return run(button, { verb, name }, ({ url }) => { location.href = url; });
    if (verb === "pack") return run(button, { verb, name }, () => {
      const url = new URL(location.href);
      url.searchParams.set("sites_pack", name);
      location.href = url.href;
    });
    const { prompt } = await import("@qino/u2/js/dialog/dialog.js");
    const to = (await prompt(ask, `${name}-2`))?.trim();
    if (to) run(button, { verb, name, to });
  });

  el.addEventListener("change", (event) => {
    const input = event.target.closest("tr[data-name] input");
    if (input?.reportValidity()) run(input, { verb: "set", name: input.closest("tr").dataset.name, [input.name]: input.valueAsNumber });
  });
});
