/* Module picker: the content blocks that can be added here, plus saved templates. */
import { html } from '@qino/pub/html.js';
import { api } from '@qino/pub/api.js';
import { t } from '../../js/t.js';
import { ctx } from '@qino/pub/qino.js';

import { modules as moduleList, shortName } from './modules.js';

const FALLBACK = () => ctx.moduleUrl + 'cms.frontend/pub/img/module_default.svg';

const label = (name) => {
  const short = shortName(name).replace(/\./g, ' ');
  return short.charAt(0).toUpperCase() + short.slice(1);
};

const svg = (icon) => html`<svg class=-img aria-hidden=true><use href="${(icon ?? FALLBACK()) + '#main'}"></svg>`;

/** Template ids come from the user's own list and the app default. */
async function templates(signal) {
  const own = await api.core['ctx-settings']('cms', 'models').get({}, { signal }).catch(() => '');
  const ids = [...new Set(String(own ?? '').split(',').map((v) => v.trim()).filter(Boolean))];
  const nodes = await Promise.all(ids.map((id) => api.cms.node(id).get({}, { signal }).catch(() => null)));
  return nodes.filter((n) => n?.type === 'c' && n.myaccess >= 2);
}

export default async function (widget, { signal }) {
  const [modules, models] = await Promise.all([
    moduleList(),
    templates(signal),
  ]);
  const icons = Object.fromEntries(modules.map((m) => [m.name, m.icon]));
  const conts = modules.filter((m) => m.kind === 'cont' && m.name !== 'cms.cont.flexible');

  await widget.html`<div class="-add -standalone">
    <header class="u2-flex -Between" style="align-items:center; margin-bottom:1em">
      <h3>${t`Modules`}</h3>
      <input class=-search placeholder="${t`Search`}..." style="width:50%">
    </header>
    <div class="add-modules -module-boxes u2-grid">
      ${conts.map((m) => html`<div itemid="${m.name}" title="${m.description}">
        <div class=-title title="${m.name}">${label(m.name)}</div>
        ${svg(m.icon)}
      </div>`)}
    </div>
    ${models.length ? html.async`
      <div class=-standalone><br><br><h3>Templates</h3></div>
      <div class="add-models -module-boxes u2-grid">
        ${models.map((n) => html`<div itemid="${n.id}">
          ${svg(icons[n.module])}
          <div class=-title title="${n.id}">${n.title}</div>
        </div>`)}
      </div>` : ''}
  </div>`;

  widget.querySelector('.-search').focus();
  widget.on('input', '.-search', (inp) => {
    const q = inp.value.toLowerCase();
    for (const b of widget.querySelectorAll('.-module-boxes > *')) {
      b.style.display = b.textContent.toLowerCase().includes(q) ? '' : 'none';
    }
  });

  widget.on('mousedown', '.-module-boxes > [itemid]', async (b, e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const { default: loading } = await import('@qino/pub/c1/loading.mjs');
    loading.mark(b);
    const id = b.getAttribute('itemid');
    if (b.closest('.add-models')) {
      const { id: copy } = await api.cms.node(id).copy.post();
      cms.panel.sidebar.set('');
      cms.cont(copy).addPosition();
    } else {
      cms.cont.add(id);
    }
  });
}
