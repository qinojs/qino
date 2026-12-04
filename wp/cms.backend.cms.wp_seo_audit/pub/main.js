// Live SERP preview & character counter inside SEO Audit dialogs.
document.addEventListener("input", (e) => {
  const el = e.target.closest("dialog [name=seo_title], dialog [name=seo_desc]");
  const dlg = el?.closest("dialog");
  if (!dlg) return;
  const isTitle = el.name === "seo_title";
  const val = el.value || (isTitle ? el.placeholder : "No meta description set yet.");
  const preview = dlg.querySelector(isTitle ? ".-title" : ".-desc");
  const counter = dlg.querySelector(isTitle ? "[data-seo-ct]" : "[data-seo-cd]");
  if (preview) preview.textContent = val;
  if (counter) counter.textContent = `(${el.value.length || (isTitle ? el.placeholder.length : 0)}/${isTitle ? 60 : 160})`;
});
