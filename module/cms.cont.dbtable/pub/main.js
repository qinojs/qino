// The list of cms.cont.dbtable: search, filters, order, pages, edits in place, new rows in a
// dialog, copy, delete, uploads.
import { api } from '@qino/pub/api.js';
import { t as tAll } from '@qino/pub/t.js';
import { initNode } from '@qino/m/cms/pub/js/cms.js';

const t = tAll.in('cms.cont.dbtable');

const debounce = (fn, ms) => { let timer; return (...a) => { clearTimeout(timer); timer = setTimeout(() => fn(...a), ms); }; };
const dialogs = () => import('@qino/u2/js/dialog/dialog.js');

initNode('cont.dbtable', init); // also wires nodes replaced by cms.reloadNode

/** Wires a node rendered like the list: its part (`cms-part`) reloads after uploads and row actions. */
export function init(root, { signal } = {}) {
  const node = api.cms.node(root.getAttribute('qcms-id'));
  const id = root.dataset.id || undefined; // the page's ?id=, which fixed fields may name
  const call = (vars) => node.api.post({ ...vars, id });
  const part = (name, vars = {}) => node.html.part(name).post({ vars: { ...vars, id } });
  const at = () => root.querySelector('[cms-part] > [data-page]')?.dataset; // where the list stands
  const page = () => Number(at()?.page) || 1;
  // only the part comes anew; the pager stays (and keeps the focus), the list tells it where it stands
  const list = async (p = page()) => {
    const el = root.querySelector('[cms-part]');
    el.innerHTML = await part(el.getAttribute('cms-part'), { page: p });
    const { page, pages, total } = at() ?? {}, pager = root.querySelector('.-pager');
    if (!pager || !page) return;
    pager.hidden = pages < 2;
    pager.querySelector('u2-pagination').setAttribute('total', pages);
    pager.querySelector('u2-pagination').setAttribute('current', page);
    pager.querySelector('.-total').textContent = total;
  };
  const valueOf = (el) => el.type === 'checkbox' ? (el.checked ? 1 : 0) : el.isContentEditable ? el.innerHTML : el.value;

  /* search and filters narrow the list, from its first page */
  root.querySelector('.-search')?.addEventListener('input', debounce(async (e) => {
    await call({ do: 'search', value: e.target.value });
    list(1);
  }, 250));
  const fields = () => [...root.querySelectorAll('[data-filter]')];
  const filter = async (...els) => {
    for (const f of fields()) f.nextElementSibling.hidden = !f.value;
    const set = fields().filter((f) => f.value).length;
    root.querySelector('.-tools .-count').textContent = set ? ` (${set})` : '';
    for (const el of els) await call({ do: 'filter', field: el.dataset.filter, value: el.value });
    list(1);
  };
  root.addEventListener('change', (e) => e.target.dataset.filter !== undefined && filter(e.target));
  root.addEventListener('input', debounce((e) => e.target.matches('input[data-filter]') && filter(e.target), 300));
  // a filter clears with its own button, all of them with reset: iOS's date picker "Reset" leaves the value in place
  root.addEventListener('click', (e) => {
    const clear = e.target.closest('[data-clear]');
    const els = clear ? [clear.previousElementSibling] : e.target.closest('[data-reset]') ? fields().filter((f) => f.value) : [];
    if (!els.length) return;
    for (const el of els) el.value = '';
    filter(...els);
  });

  /* a field saves as it changes */
  const save = async (el) => {
    const row = el.closest('[data-row]');
    if (!row) return;
    el.classList.add('-saving');
    const res = await call({ do: 'update', row: row.dataset.row, field: el.dataset.f, value: valueOf(el) });
    el.classList.remove('-saving');
    if (res?.error) (await dialogs()).alert(res.error);
  };
  root.addEventListener('change', (e) => e.target.dataset.f && !e.target.isContentEditable && save(e.target));
  root.addEventListener('focusout', (e) => e.target.dataset.f && e.target.isContentEditable && save(e.target));

  // a file for a field: the one given (dropped), else one picked; the tile is dimmed meanwhile
  const send = async (tile, row, field, file) => {
    const body = new FormData();
    body.append('file', file);
    const url = new URL(location.href);
    url.search = new URLSearchParams({ dbtable_upload: root.getAttribute('qcms-id'), row, field, ...id ? { id } : {} });
    tile.classList.add('-saving');
    const res = await fetch(url, { method: 'POST', body, headers: { 'x-csrf-token': globalThis.qino?.csrfToken ?? '' } });
    tile.classList.remove('-saving');
    if (!res.ok) (await dialogs()).alert(await res.text());
    return res.ok;
  };
  const upload = (tile, row, field) => new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file' });
    input.addEventListener('change', () => input.files[0] ? send(tile, row, field, input.files[0]).then(resolve) : resolve(false));
    input.click();
  });

  // a file dropped on a tile goes to its field — not to the CMS, which would add it to the node
  const tileOf = (e) => e.dataTransfer?.types.includes('Files') && e.target.closest?.('.-tile[data-upload]');
  root.addEventListener('dragover', (e) => {
    const tile = tileOf(e);
    if (!tile) return;
    e.preventDefault();
    e.stopPropagation();
    tile.classList.add('-drop');
  });
  root.addEventListener('dragleave', (e) => e.target.closest?.('.-tile')?.classList.remove('-drop'));
  // while a file is dragged over the page, the tiles show they take one; off as it drops or leaves the window,
  // and with the first mouse move after it (a cancelled drag of a file from outside tells the page nothing)
  const dragging = (on) => {
    root.classList.toggle('-fileDrag', on);
    if (!on) for (const tile of root.querySelectorAll('.-tile.-drop')) tile.classList.remove('-drop');
  };
  document.addEventListener('dragenter', (e) => e.dataTransfer?.types.includes('Files') && dragging(true), { signal });
  document.addEventListener('dragleave', (e) => !e.relatedTarget && dragging(false), { signal });
  document.addEventListener('drop', () => dragging(false), { signal });
  document.addEventListener('mousemove', () => root.classList.contains('-fileDrag') && dragging(false), { signal });
  root.addEventListener('drop', async (e) => {
    const tile = tileOf(e);
    if (!tile) return;
    e.preventDefault();
    e.stopPropagation();
    tile.classList.remove('-drop');
    const file = e.dataTransfer.files[0];
    if (file && await send(tile, tile.closest('[data-row]').dataset.row, tile.dataset.upload, file)) list();
  });

  /* a new row: its fields in a dialog */
  const insert = async () => {
    const { modal } = await dialogs();
    const add = (close) => async function () {
      const values = {};
      for (const el of this.element.querySelectorAll('[data-f]')) values[el.dataset.f] = valueOf(el);
      const res = await call({ do: 'insert', values });
      if (res?.error) return (await dialogs()).alert(res.error);
      await list();
      if (close) this.element.close();
      else this.element.querySelector('.-body').innerHTML = await part('insert');
    };
    await modal({
      body: `<div class=-body>${await part('insert')}</div>`,
      buttons: [{ title: await t`Add`, type: 'button', action: add(false) }, { title: await t`Add and close`, type: 'button', action: add(true) }, { title: await t`Cancel` }],
      init: (el) => el.classList.add('-dbtable'),
    });
  };

  // the pager's buttons load the page into the list; releases before 2.0.0-beta.5 make links, which must not navigate
  root.addEventListener('u2-pagination-change', (e) => {
    e.preventDefault();
    list(e.detail.page);
  });

  root.addEventListener('click', async (e) => {
    const target = e.target;
    if (target.closest('.-new')) return insert();

    const file = target.closest('[data-upload], [data-clear]');
    const fileRow = file?.closest('[data-row]');
    if (fileRow) {
      if (file.dataset.clear) {
        if (!await (await dialogs()).confirm(await t`Remove the file?`)) return;
        await call({ do: 'clear', row: fileRow.dataset.row, field: file.dataset.clear });
      } else if (!await upload(file, fileRow.dataset.row, file.dataset.upload)) return;
      return list();
    }

    const th = target.closest('th[data-sort]');
    if (th && !target.isContentEditable) {
      const res = await call({ do: 'order', field: th.dataset.f });
      if (res?.order) list(1);
      return;
    }

    const action = target.closest('[data-do]');
    const row = action?.closest('[data-row]');
    if (!row) return;
    const what = action.dataset.do;
    if (what === 'delete' && !await (await dialogs()).confirm(await t`Delete the row?`)) return;
    const res = await call({ do: what, row: row.dataset.row });
    if (res?.error) return (await dialogs()).alert(res.error);
    what === 'delete' ? row.remove() : list();
  });
}
