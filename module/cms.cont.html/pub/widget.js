/* Panel widget: the node's own html/css/js, opened in the file editor. */
import { html } from '@qino/pub/html.js';
import { api } from '@qino/pub/api.js';
import { t } from '@qino/pub/t.js';

export const lazy = true;
export const css = `qcms-widget > .-htmlFiles { display:flex; flex-wrap:wrap; gap:.5rem; align-items:baseline; }`;

const LABELS = { html: 'HTML', css: 'CSS', js: 'JavaScript' };

export default async function (widget, { node, signal }) {
  const files = await api.cms.node(node.id).api.post({ do: 'getFileEditorLinks' }, { signal }) ?? [];
  if (!files.length) return; // no file editor linked, nothing to offer

  await widget.html`<div class=-htmlFiles>
    ${t.in('cms.cont.html')`Open:`}
    ${files.map((f) => html`<a data-file="${f.key}" target=_blank href="${f.url}" title="${f.name}">${LABELS[f.key] ?? f.name}</a>`)}
  </div>`;
  widget.on('click', '.-htmlFiles a', async (link, event) => {
    event.preventDefault();
    const tab = open('about:blank', '_blank');
    try {
      await api['cms.cont.html'].node(node.id).codefiles[link.dataset.file].get({}, { signal });
      if (tab) tab.location.href = link.href;
    } catch (error) {
      tab?.close();
      throw error;
    }
  });
}
