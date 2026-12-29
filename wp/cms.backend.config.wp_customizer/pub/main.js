// Device preview: resize the preview frame.
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-preview-width]");
  if (btn) document.getElementById("wp-customizer-frame").style.width = btn.dataset.previewWidth;
});
// Color picker: mirror value into adjacent text input.
document.addEventListener("input", (e) => {
  const el = e.target.closest(".wp-color-row > input[type=color]");
  if (el?.nextElementSibling) el.nextElementSibling.value = el.value;
});
// Customizer JSON / theme.json file picker: populate textarea before submit.
document.addEventListener("change", async (e) => {
  const inp = e.target.closest("input[data-design-file]");
  const file = inp?.files?.[0];
  const area = inp?.form?.querySelector("textarea[name=design_json]");
  if (file && area) area.value = await file.text();
});
