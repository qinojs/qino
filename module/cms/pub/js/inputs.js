/* Form fields that choose a page, as tags, so a settings schema can name them too:
     <cms-page-input name=startPage value=146>   a page and nothing else, shown by its title
     <cms-link-input name=url value=…>           a page (its id) or any address
     { type: "integer", "x-html": { tag: "cms-page-input" } }
   Each holds a <u2-combobox> around a native field, which has the name and the value and fires `input` and
   `change`. `value` of the tag reads and sets it. Needs js: without it there is nothing to search with. */
import { ctx } from '@qino/pub/qino.js';

// what belongs to the native field; the rest (class, style, data-*) stays on the tag
const FIELD_ATTRS = ['id', 'name', 'value', 'required', 'disabled', 'title', 'placeholder', 'aria-label', 'aria-labelledby', 'aria-describedby'];

class LinkInput extends HTMLElement {
  #field;

  connectedCallback() {
    if (this.#field) return; // moved
    const { value } = this, { customElementRegistry } = this.getRootNode();
    const tmp = document.createElement('div', { customElementRegistry }); // not connected: complete before the combobox starts
    tmp.innerHTML = `<u2-combobox src="${ctx.appUrl}api/cms/nodes?q={query}">${this.constructor.field}</u2-combobox>`;
    const field = this.#field = tmp.firstChild.firstChild;
    for (const name of FIELD_ATTRS) {
      if (!this.hasAttribute(name)) continue;
      field.setAttribute(name, this.getAttribute(name));
      this.removeAttribute(name);
    }
    if (field.options) {
      field.options[0].text = field.getAttribute('placeholder') ?? '';
      this.value = value;
      field.selectedOptions[0].defaultSelected = true; // what a form reset returns to
    }
    this.replaceChildren(tmp.firstChild);

    // the page's own u2 may be an older release or none; a shadow root of the cms loads what it holds itself
    if (this.getRootNode() === document) {
      import('@qino/u2/u2/utils.js').then(({ importCss }) => importCss(import.meta.resolve('@qino/u2/el/combobox/combobox.css')));
      import('@qino/u2/u2/Element.js').then(({ useEl }) => useEl(this, 'combobox'));
    }
  }

  get value() { return this.#field?.value ?? this.getAttribute('value') ?? ''; }
  set value(value) {
    const field = this.#field;
    if (!field) return this.setAttribute('value', value ?? '');
    if (field.options) {
      value = Number(value) ? String(value) : ''; // 0: a cleared integer setting
      // without a text: the combobox asks for the title
      if (![...field.options].some((option) => option.value === value)) field.add(new Option('', value));
    }
    field.value = value ?? '';
    field.parentNode.sync?.();
  }
  static field = '<input>';
}
class PageInput extends LinkInput {
  static field = '<select><option value=""></option></select>'; // the empty one: it can be cleared
}

/** Define the tags where they are to be used: a shadow root may have a registry of its own. */
export function defineInputs(registry) {
  registry.define('cms-link-input', LinkInput);
  registry.define('cms-page-input', PageInput);
}
defineInputs(customElements);
