import { api } from "@qino/pub/api.js";

export function terms(element, taxonomy) {
  const owner = element.closest(".wp-acf, wp-acf-fields") ?? element;
  owner.terms ??= new Map();
  if (!owner.terms.has(taxonomy)) {
    const request = api["wp.taxonomy"].terms.get({ taxonomy })
      .then(rows => new Map(rows.map(row => [String(row.id), row.name])));
    owner.terms.set(taxonomy, request);
  }
  return owner.terms.get(taxonomy);
}

customElements.define("wp-acf-term", class extends HTMLElement {
  async connectedCallback() {
    try {
      const names = await terms(this, this.dataset.taxonomy);
      this.textContent = names.get(this.dataset.id) ?? "—";
    } catch { this.textContent = "—"; }
  }
});
