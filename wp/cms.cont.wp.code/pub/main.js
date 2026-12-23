document.addEventListener("click", async (e) => {
  const btn = e.target.closest(".wp-code > .-bar > .-copy");
  if (!btn || btn.textContent === "Copied") return;
  const code = btn.closest(".wp-code")?.querySelector("u2-code, code")?.textContent ?? "";
  try {
    await navigator.clipboard.writeText(code.trim());
    const prev = btn.textContent;
    btn.textContent = "Copied";
    setTimeout(() => { btn.textContent = prev; }, 1400);
  } catch { /* clipboard unavailable */ }
});
