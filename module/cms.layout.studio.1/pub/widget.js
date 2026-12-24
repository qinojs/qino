import { t as tAll } from "@qino/pub/t.js";

const t = tAll.in("cms.layout.studio.1");

/** The panel covers the page, the setup bar leaves it visible. So here is only its button. */
export default async function (widget, { node }) {
  widget.head = t`Design`;
  await widget.html`<p>${t`Logo, colors, navigation and fonts. The page shows every change at once.`}</p>
    <button type=button class=-setup>${t`Set up website`}</button>`;
  widget.on("click", ".-setup", async () => {
    const { open } = await import("./setup.js");
    await open(node.id);
  });
}
