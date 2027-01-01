/** The site CSS may choose `font-size: fit` for the title. Only then does u2-textfit wrap it. */
export function fitTitle(page) {
  const title = page.querySelector('#content > [qcms-mod="cont.flexible"] > section h1');
  if (!title) return;
  const wrapper = title.closest("u2-textfit"), fit = getComputedStyle(title).getPropertyValue("--fit").trim() === "1";
  if (wrapper) return fit ? wrapper.schedule?.() : wrapper.replaceWith(title);
  // Never put a measurement wrapper into the rich text that the CMS saves.
  if (!fit || title.parentElement.closest("[contenteditable]") || title.querySelector("u2-textfit")) return;
  const el = document.createElement("u2-textfit");
  title.replaceWith(el);
  el.append(title);
}
