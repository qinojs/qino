// Copy a file's absolute url, with a short confirmation on the button.
document.addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-copy-url]");
  if (!btn || btn.textContent === btn.dataset.copied) return;
  navigator.clipboard.writeText(new URL(btn.dataset.copyUrl, location.origin).href).catch(console.warn);
  const label = btn.textContent;
  btn.textContent = btn.dataset.copied;
  setTimeout(() => btn.textContent = label, 1200);
});
