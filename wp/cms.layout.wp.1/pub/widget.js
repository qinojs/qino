/* Panel widget: per-page container/sidebar override, site-wide layout defaults, u2 release, and layout files. */
import { html } from '@qino/pub/html.js';
import { api } from '@qino/pub/api.js';
import { t } from '@qino/pub/t.js';

import { bindSettings } from '@qino/m/cms/pub/js/cms.js';

export const lazy = true;
export const css = `
qcms-widget > .-wpLayout { display:grid; gap:.75em; }
qcms-widget > .-wpLayout fieldset { display:grid; gap:.5em; margin:0; padding:.6em; }
qcms-widget > .-wpLayout label { display:grid; gap:.2em; }
qcms-widget > .-wpLayout label.-check { display:flex; align-items:center; gap:.45em; }
qcms-widget > .-wpLayout .-files a { display:block; }
`;

const opts = (entries, current) => entries.map(([value, label]) =>
  html`<option value="${value}" ${value === current ? 'selected' : ''}>${label}</option>`);

export default async function (widget, { node, signal }) {
  const data = await api.cms.node(node.id).api.post({ do: 'getLayout' }, { signal });
  if (!data) return;

  const { page, layout } = data;
  const containers = [
    ['normal', await t`Normal`],
    ['narrow', await t`Narrow`],
    ['full', await t`Full width`],
  ];
  const sidebars = [
    ['none', await t`None`],
    ['left', await t`Left`],
    ['right', await t`Right`],
  ];
  const footCols = [
    ['', await t`Auto`],
    ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'],
  ];
  const inherit = [['', await t`Default`]];

  await widget.html`<div class=-wpLayout>
    ${page.canWrite ? html.async`<fieldset class=-page>
      <legend>${t`This page`}</legend>
      <label>${t`Container`}
        <select setting=container>${opts([...inherit, ...containers], page.container)}</select>
      </label>
      <label>${t`Sidebar`}
        <select setting=sidebar>${opts([...inherit, ...sidebars], page.sidebar)}</select>
      </label>
    </fieldset>` : ''}

    ${layout ? html.async`<fieldset class=-site>
      <legend>${t`Site-wide defaults`}</legend>
      <label>${t`Container`}
        <select setting=container>${opts(containers, layout.container)}</select>
      </label>
      <label>${t`Sidebar`}
        <select setting=sidebar>${opts(sidebars, layout.sidebar)}</select>
      </label>
      <label class=-check>
        <input type=checkbox setting=stickyHeader ${layout.stickyHeader ? 'checked' : ''}>
        <span>${t`Sticky header`}</span>
      </label>
      <label class=-check>
        <input type=checkbox setting=showTagline ${layout.showTagline ? 'checked' : ''}>
        <span>${t`Show tagline`}</span>
      </label>
      <label>${t`Footer columns`}
        <select setting=footerColumns>${opts(footCols, layout.footerColumns)}</select>
      </label>
      <label>${t`u2 release`}
        <input setting=u2Version value="${layout.u2Version}" placeholder="${layout.u2Default}" pattern="\\d+\\.\\d+\\.\\d+|qino">
      </label>
      ${layout.files.length ? html.async`<div class=-files>
        <p>${t`Edit the files of this layout:`}</p>
        ${layout.files.map((f) => html`<a data-key="${f.key}" target=_blank href="${f.url}">${f.name}</a>`)}
      </div>` : ''}
    </fieldset>` : ''}
  </div>`;

  // Bind each section to its own Qino node (current page vs. global layout page)
  const pageBox = widget.querySelector('.-page');
  const siteBox = widget.querySelector('.-site');
  if (pageBox) bindSettings({ on: (ev, sel, fn) => widget.on(ev, `.-page ${sel}`, fn) }, api.cms.node(page.id));
  if (siteBox) bindSettings({ on: (ev, sel, fn) => widget.on(ev, `.-site ${sel}`, fn) }, api.cms.node(layout.id));

  // Live preview of data attributes on #container in edit mode
  widget.on('input', '[setting]', () => {
    const shell = document.getElementById('container');
    if (!shell) return;
    const pCont = pageBox?.querySelector('[setting=container]')?.value || '';
    const pSide = pageBox?.querySelector('[setting=sidebar]')?.value || '';
    const lCont = siteBox?.querySelector('[setting=container]')?.value || layout?.container || 'normal';
    const lSide = siteBox?.querySelector('[setting=sidebar]')?.value || layout?.sidebar || 'none';
    shell.dataset.container = pCont || lCont;
    shell.dataset.sidebar = pSide || lSide;
    if (siteBox) {
      shell.dataset.sticky = siteBox.querySelector('[setting=stickyHeader]')?.checked ? '1' : '0';
      shell.dataset.tagline = siteBox.querySelector('[setting=showTagline]')?.checked ? '1' : '0';
      shell.dataset.footCols = siteBox.querySelector('[setting=footerColumns]')?.value || 'auto';
    }
  });

  widget.on('click', '.-files a', async (link, event) => {
    event.preventDefault();
    const tab = globalThis.open('about:blank', '_blank');
    try {
      await api.cms.node(node.id).api.post({ do: 'openFile', key: link.dataset.key }, { signal });
      if (tab) tab.location.href = link.href;
    } catch (error) {
      tab?.close();
      throw error;
    }
  });
}
