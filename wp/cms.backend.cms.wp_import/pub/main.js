// Load uploaded WXR XML file into the form's xml textarea.
document.addEventListener("change", (e) => {
  const el = e.target.closest("input[type=file][data-wxr-file]");
  if (el?.files?.[0] && el.form?.xml) el.files[0].text().then((t) => { el.form.xml.value = t; });
});

document.addEventListener("click", async e => {
  const button = e.target.closest("[data-wxr-export]");
  if (!button) return;
  button.disabled = true;
  try {
    const { api } = await import("@qino/pub/api.js");
    const xml = await api["wp.import"].wxr.get();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([xml], { type: "application/xml" }));
    link.download = "acf-content.xml";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  } catch (error) {
    const { alert } = await import("@qino/u2/js/dialog/dialog.js");
    await alert(error.message);
  } finally {
    button.disabled = false;
  }
});
