// "Select all": toggles every row checkbox bound to the bulk form.
document.addEventListener("change", (e) => {
  const all = e.target.closest("input[data-select-all]");
  if (all) for (const c of document.querySelectorAll(`input[form="${all.dataset.selectAll}"]`)) c.checked = all.checked;
});
