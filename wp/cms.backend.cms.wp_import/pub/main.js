// Load uploaded WXR XML file into the form's xml textarea.
document.addEventListener("change", (e) => {
  const el = e.target.closest("input[type=file][data-wxr-file]");
  const file = el?.files?.[0];
  if (!file || !el.form?.xml) return;
  file.text().then(text => {
    if (file !== el.files[0]) return;
    el.form.xml.value = text;
    el.form.xml.dispatchEvent(new Event("change"));
  });
});

customElements.define("wp-wxr-users", class extends HTMLElement {
  connectedCallback() {
    if (this.querySelector("datalist")) return;
    const xml = this.closest("form").elements.xml;
    const list = this.querySelector("div");
    const authors = document.createElement("datalist");
    authors.id = "authors-" + crypto.randomUUID();
    this.append(authors);
    const refresh = () => {
      list.replaceChildren();
      authors.replaceChildren();
      const header = xml.value.split("<item>", 1)[0];
      for (const [author] of header.matchAll(/<wp:author>[\s\S]*?<\/wp:author>/gi)) {
        const id = author.match(/<wp:author_id>\s*(\d+)\s*<\/wp:author_id>/i)?.[1];
        const login = author.match(/<wp:author_login>([\s\S]*?)<\/wp:author_login>/i)?.[1];
        if (id) authors.append(new Option(login?.replace(/^<!\[CDATA\[|\]\]>$/g, "") ?? id, id));
      }
    };
    xml.onchange = refresh;
    refresh();
    const sync = () => {
      const seen = new Set();
      for (const row of list.children) {
        const [id, login] = row.querySelectorAll("input");
        const key = String(Number(id.value));
        login.name = id.value ? "acf_user_" + key : "";
        id.setCustomValidity(id.value && seen.has(key) ? this.dataset.duplicate : "");
        seen.add(key);
      }
    };
    this.querySelector(":scope > button").onclick = () => {
      const row = this.querySelector("template").content.firstElementChild.cloneNode(true);
      const id = row.querySelector("input");
      id.setAttribute("list", authors.id);
      row.oninput = sync;
      row.querySelector("button").onclick = () => { row.remove(); sync(); };
      list.append(row);
      id.focus();
    };
  }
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
