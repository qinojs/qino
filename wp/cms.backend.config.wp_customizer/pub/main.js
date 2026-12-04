// Device preview: resize the preview frame.
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-preview-width]");
  if (btn) document.getElementById("wp-customizer-frame").style.width = btn.dataset.previewWidth;
});
