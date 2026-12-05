/* Advanced node settings: navigation flags, identifier, base node, subpage definition. */
import { html } from '@qino/pub/html.js';
import { api } from '@qino/pub/api.js';
import { t } from '../../js/t.js';

const MODELS = ['cms', 'models'];

export const css = `
.-advanced label { display:block; margin-bottom:.8em; }
.-advanced table { margin-bottom:.8em; }
.-advanced .-name, .-advanced .-basis { width:15rem; }
.-advanced .-childXML { display:block; width:100%; height:7.5rem; }
`;

export default async function (widget, { node, superuser, signal }) {
  const ref = api.cms.node(node.id);
  const id = String(node.id);
  const [vs, settings, models] = await Promise.all([
    ref.get({}, { signal }),
    ref.settings.get({}, { signal }),
    // the model list is an app setting: superusers only, and nobody else may write it
    superuser ? api.core.settings(MODELS).get({}, { signal }) : null,
  ]);
  const modelIds = String(models ?? '').split(',').map((v) => v.trim()).filter(Boolean);

  widget.head = t`Advanced`;

  await widget.html`<div class=-advanced>
    <label><input class=-visible type=checkbox ${vs.visible ? 'checked' : ''}> ${t`Visible in navigation`}</label>
    <label><input class=-searchable type=checkbox ${vs.searchable ? 'checked' : ''}> ${t`Searchable`}</label>
    ${superuser
      ? html.async`<label><input class=-model type=checkbox ${modelIds.includes(id) ? 'checked' : ''}> ${t`Show as template under "Modules"`}</label>`
      : ''}
    <table><tbody style="vertical-align:middle">
      <tr>
        <td>${t`Identifier`} (${t`Layout position`}):
        <td><input class=-name value="${vs.name}">
      <tr>
        <td>${t`Base`}:
        <td><input class=-basis type=qgcms-page value="${vs.basis}">
    </table>
    ${t`Subpage definition`}
    <textarea class=-childXML rows=4>${settings?.childXML}</textarea>
  </div>`;

  // Nested widgets, framed with native <details> so the panel's toggle handler persists state.
  for (const [name, title] of [['sets', await t`Settings`], ['txts', await t`Texts`]]) {
    const det = document.createElement('details');
    det.open = !!cms.panel.widgets.has(name)?.get({ silent: true });
    det.innerHTML = `<summary><span class=-title>${title}</span></summary>`;
    const child = widget.widget(new URL(`./${name}.js`, import.meta.url), { node });
    child.className = '-content';
    child.setAttribute('widget', name); // key for the saved open state
    det.append(child);
    widget.append(det);
  }

  widget.on('change', '.-visible', (inp) => ref.patch({ visible: inp.checked }));
  widget.on('change', '.-searchable', (inp) => ref.patch({ searchable: inp.checked }));
  widget.on('change', '.-name', (inp) => ref.patch({ name: inp.value }));
  widget.on('change', '.-childXML', (inp) => ref.settings.childXML.put({ value: inp.value }));
  // "base" is the parent; changing it moves the node. The picker sets the value without a change
  // event, so use focusout — only on real changes, else the siblings get reordered.
  widget.on('focusout', '.-basis', (inp) => {
    if (!inp.value || inp.value === String(vs.basis)) return;
    api.cms.node(inp.value)['insert-before'].put({ id }).then(() => widget.reload());
  });
  widget.on('change', '.-model', (inp) => {
    const next = modelIds.filter((value) => value !== id);
    if (inp.checked) next.push(id);
    api.core.settings(MODELS).put({ value: next.join(',') }).then(() => widget.reload());
  });
}
