document.addEventListener("click", async (e) => {
  const btn = e.target.closest(".wp-share > .-copy");
  if (!btn || btn.textContent === "✓") return;
  try {
    await navigator.clipboard.writeText(btn.dataset.url || location.href);
    const prev = btn.textContent;
    btn.textContent = "✓";
    setTimeout(() => { btn.textContent = prev; }, 1200);
  } catch { /* clipboard unavailable */ }
});
