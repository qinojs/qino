import { initNode } from "@qino/m/cms/pub/js/cms.js";

// The player waits in a template: nothing reaches the provider before the click.
initNode("cont.video.embed", (el) => {
  const ask = el.querySelector(".-ask");
  ask?.querySelector("button").addEventListener("click", () => {
    const frame = ask.querySelector("template").content.firstElementChild;
    ask.replaceWith(frame);
    frame.focus();
  });
});
