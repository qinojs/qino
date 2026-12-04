// Load uploaded WXR XML file into the form's xml textarea.
document.addEventListener("change", (e) => {
  const el = e.target.closest("input[type=file][data-wxr-file]");
  if (el?.files?.[0] && el.form?.xml) el.files[0].text().then((t) => { el.form.xml.value = t; });
});
