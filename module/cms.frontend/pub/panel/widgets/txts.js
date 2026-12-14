/* Every text field of this node, editable in place. */
import { html } from '@qino/pub/html.js';
import { api } from '@qino/pub/api.js';
import { t } from '../../js/t.js';

export const lazy = true;
export const css = `
.-txts { width:100%; }
.-txts .-txt { max-height:1.9em; min-height:1.9em; overflow:auto; padding:.4em; resize:vertical;
  transition:max-height .1s; border:1px solid var(--color-text); outline-offset:-1px; }
.-txts .-txt:hover { max-height:6em; }
.-txts .-txt:focus { max-height:30em; border-color:var(--cms-color); }
`;

export default async function (widget, { node, signal }) {
  const texts = await api.cms.node(node.id).texts.get({ values: true }, { signal });

  widget.head = t`Texts`;
  widget.badge = Object.keys(texts).length;

  await widget.html`<table class=-txts>
    ${Object.entries(texts).map(([name, text]) => html`<tr>
      <td>${name}
      <td style="width:70%"><div class=-txt cmstxt=${text.id} contenteditable role=textbox aria-multiline=true aria-label="${name}">${html.raw(text.value)}</div>`)}
  </table>`;
}
