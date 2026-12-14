import { api } from "@qino/pub/api.js";
import { unhee } from "@qino/pub/html.js";

// Resolve only visible references through the CMS so access, language and URLs stay current.
class AcfPage extends HTMLElement {
  connectedCallback() {
    const id = this.dataset.id;
    if (!/^[1-9]\d*$/.test(id)) return;
    this.observer = new IntersectionObserver(entries => {
      if (!this.isConnected || !entries.some(entry => entry.isIntersecting)) return;
      this.observer.disconnect();
      const lang = document.documentElement.lang;
      const first = this.getRootNode().querySelector(`wp-acf-page[data-id="${id}"]`);
      first.page ??= api.cms.node(id).get({ lang });
      first.page.then(page => {
        if (!this.isConnected) return;
        if (!page.online || !page.myaccess) {
          this.textContent = "—";
          return;
        }
        const link = this.querySelector("a");
        const title = unhee(page.title.replace(/<[^>]*>/g, ""));
        if (!link) this.textContent = title;
        else {
          link.textContent = title;
          const url = new URL(page.url, location.href);
          if (url.origin === location.origin) link.href = url.href;
        }
      }).catch(error => {
        if ([401, 403, 404].includes(error.status)) this.textContent = "—";
      });
    });
    this.observer.observe(this);
  }

  disconnectedCallback() {
    this.observer?.disconnect();
  }
}

customElements.define("wp-acf-page", AcfPage);
