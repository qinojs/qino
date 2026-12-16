/* Panel widget: the table, its columns — along references into other tables too —, what each field
   allows, the list's options and the SQL it makes. Each change saves itself. `setup()` makes it for
   nodes showing the table otherwise: only some `flags`, without the `list` options. Who is no
   superuser gets only the options on how the list shows. */
import { html, unhee } from '@qino/pub/html.js';
import { api } from '@qino/pub/api.js';
import { t as all } from '@qino/pub/t.js';

import { bindSettings } from '@qino/m/cms/pub/js/cms.js';

const t = all.in('cms.cont.dbtable');

export const css = `
.-dbtable {
  details { margin-block:.6em; }
  summary { cursor:pointer; font-weight:bold; }
  label { display:block; margin-block:.3em; }
  :is(input:not([type=checkbox]), select, textarea) { width:100%; box-sizing:border-box; }

  .-tree ul { list-style:none; margin:0; padding-left:1.2em; }
  .-tree > ul { padding-left:0; }
  .-tree li > label { display:inline; }
  .-tree .-open { padding:0 .2em; cursor:pointer; }
  .-tree .-type { color:#999; font-size:.85em; }

  /* the fields as a table: a row each, the flags in columns under upright heads; one grid, the head and
     each field share its columns (subgrid). Columns: handle, name, type, up to six flags, details. */
  .-fields { display:grid; grid-template-columns:auto minmax(0,1fr) minmax(4.5em,7em) repeat(7, auto); }
  :is(.-fields > .-th, .-list, .-field) { display:grid; grid-column:1 / -1; grid-template-columns:subgrid; align-items:center; }
  .-fields > .-th { align-items:end; font-size:.85em; color:#777;
    > * { padding:.2em .25em; }
    > .-flag { writing-mode:vertical-rl; rotate:180deg; justify-self:center; white-space:nowrap; } }
  .-field { border-top:1px solid var(--color-area);
    > * { padding:.25em; }
    > .-name { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; cursor:pointer; }
    > select { width:100%; }
    > .-flag { justify-self:center; margin:0 .25em; }
    > button { padding:0 .2em; --size:calc(var(--rem) * 1.4); }
    > .-handle { cursor:n-resize; }
  }
  .-more { grid-column:1 / -1; display:none; padding:.4em .6em .8em; }
  .-field[open] .-more { display:block; }
  .-field[open] .-toggle u2-ico { rotate:180deg; }
  /* only what the chosen type uses */
  .-field:not(:has([name=type] :checked[value=select])) .-choices,
  .-field:not(:has([name=type] :checked[value=reference])) .-ref,
  .-field:not(:has([name=type] :checked[value=image])) .-size,
  .-field:not(:has([name=type] :checked[value=textarea])) .-cut { display:none; }
  .-sql { white-space:pre-wrap; word-break:break-all; font-size:.85em; }
}
`;

export const setup = ({ flags, list = true } = {}) => async function (widget, { node, dialogs, signal }) {
  const ref = api.cms.node(node.id);
  const call = (vars) => ref.api.post(vars);
  const lang = document.documentElement.lang;
  const [settings, texts, { superuser, tables, types }] = await Promise.all([
    ref.settings.get({}, { signal }),
    ref.texts.get({ values: true, lang }, { signal }),
    call({ do: 'tables' }),
    import('@qino/u2/attr/dropzone/dropzone.js'),
    import('@qino/u2/attr/draghandle/draghandle.js'),
  ]);
  const fields = settings.fields ?? {};
  const all = Object.keys(fields);
  const order = String(settings.field_order ?? '').split(',').filter((n) => all.includes(n));
  const names = [...order, ...all.filter((n) => !order.includes(n))];
  const pathOf = (name) => fields[name]?.path || name;
  widget.badge = names.length;

  const FLAGS = [
    ['edit', t`Edit`], ['insert', t`New`],
    ['search', t`Search`], ['sort', t`Sort`], ['filter', t`Filter`], ['fix', t`Fixed`],
  ].filter(([key]) => !flags || flags.includes(key));
  const checked = (v) => v === true || v === 1 || v === '1' ? 'checked' : '';
  const txt = (name) => texts[name] ?? { id: '', value: '' };
  const option = (value, active, label = value) => html.async`<option value="${value}" ${value === String(active ?? '') ? 'selected' : ''}>${label}`;

  /* the columns of a table; a reference opens the columns of the row it points to, a table pointing here its own */
  const columns = async (table, prefix) => {
    const { columns = [], children = [] } = await call({ do: 'columns', table });
    return html.async`<ul>${columns.map((c) => {
      const path = prefix + c.name;
      const used = names.some((n) => pathOf(n) === path);
      return html`<li data-path="${path}">
        ${c.parent ? html`<span class=-open data-table="${c.parent}" title="${c.parent}">▸</span>` : ''}
        <label><input type=checkbox class=-use ${used ? 'checked' : ''}> ${c.name}</label>
        <span class=-type>${c.type}${c.primary ? ' · key' : ''}${c.parent ? ' → ' + c.parent : ''}</span>`;
    })}${children.map((step) => html`<li data-path="${prefix + step}">
        <span class=-open data-table="${step.split('-')[0]}" title="${step.split('-')[0]}">▸</span> ${step.replace('-', '.')} <span class=-type>←</span>`)}</ul>`;
  };

  const field = (name) => {
    const set = fields[name] ?? {}, title = txt(name + '_title');
    return html.async`<div class=-field itemid=${name} draggable>
      <button type=button class="u2-unstyle -handle" u2-draghandle title="${t`Reorder`}"><u2-ico icon=drag_indicator>⠿</u2-ico></button>
      <span class=-name title="${pathOf(name)}">${unhee(title.value) || name}</span>
      <select name=type setting="fields.${name}.type" aria-label="${t`Type`}">${option('', set.type, t`automatic`)}${types.map((type) => option(type, set.type))}</select>
      ${FLAGS.map(([key, label]) =>
        html.async`<input type=checkbox class=-flag setting="fields.${name}.${key}" ${checked(set[key])} title="${label}" aria-label="${label}">`)}
      <button type=button class="u2-unstyle -toggle" aria-expanded=false title="${t`Details`}"><u2-ico icon=expand_more>▾</u2-ico></button>
      <div class=-more>
        <label>${t`Label`} (${lang}):<input value="${unhee(title.value)}" cmstxt=${title.id} cmslang=${lang}></label>
        <label>${t`Column`}:<input value="${pathOf(name)}" readonly></label>
        <label>${t`Default value`} <small>({user}, {id})</small>:<input setting="fields.${name}.default" value="${set.default}"></label>
        ${list ? html.async`<label>${t`Width`}:<input setting="fields.${name}.width" value="${set.width}" placeholder="120"></label>` : ''}
        <label>${t`Link to page`} (id/URL):<input setting="fields.${name}.link" value="${set.link}"></label>
        <label class=-choices>${t`Choices, one per line (value=Label)`}:<textarea setting="fields.${name}.choices">${set.choices}</textarea></label>
        <label class=-ref>${t`Label of the row pointed to`} (SQL):<input setting="fields.${name}.ref_label" value="${set.ref_label}" placeholder="name"></label>
        <label class="${pathOf(name).includes('-') ? '' : '-ref'}">${pathOf(name).includes('-') ? t`Only rows where` : t`Rows offered`} (SQL WHERE):<input setting="fields.${name}.ref_where" value="${set.ref_where}"></label>
        ${pathOf(name).includes('-') ? html.async`<label>${t`Order`} (SQL ORDER BY):<input setting="fields.${name}.ref_order" value="${set.ref_order}" placeholder="main DESC"></label>` : ''}
        <label class=-size>${t`Size`}:<input setting="fields.${name}.size" value="${set.size}" placeholder="30x20"></label>
        ${list ? html.async`<label class=-cut>${t`Characters in the list`}:<input type=number setting="fields.${name}.cut" value="${set.cut}"></label>` : ''}
        <button type=button class=-remove>${t`Remove field`}</button>
      </div>
    </div>`;
  };

  await widget.html`<div class=-dbtable>
    ${superuser ? html.async`<label>${t`Table`}:<select class=-table>${option('', settings.table, '–')}${tables.map((tb) => option(tb, settings.table))}</select></label>`
      : html.async`<p>${t`Table`}: ${settings.table || '–'}</p><u2-alert open>${t`Superuser required to change the table, fields and permissions.`}</u2-alert>`}
    ${settings.table ? html.async`
      ${superuser ? html.async`
      <details ${names.length ? '' : 'open'}><summary>${t`Columns`}</summary>
        <div class=-tree>${columns(settings.table, '')}</div>
      </details>
      <details open><summary>${t`Fields`} (${names.length})</summary>
        <div class=-fields>
          <div class=-th><span></span><span>${t`Field`}</span><span>${t`Type`}</span>${FLAGS.map(([, label]) => html.async`<span class=-flag>${label}</span>`)}<span></span></div>
          <div class=-list u2-dropzone>${names.map(field)}</div>
        </div>
      </details>` : ''}
      ${list ? html.async`<details><summary>${t`List`}</summary>
        <label>${t`Rows per page`}:<input type=number setting=limit value="${settings.limit ?? 20}" min=1></label>
        <label>${t`Order`}:<input setting=order value="${settings.order}" placeholder="name, date DESC" list=dbtable-fields></label>
        <label>${t`Search text to start with`}:<input setting=search value="${settings.search}"></label>
        <label><input type=checkbox setting=search_reset ${checked(settings.search_reset)}> ${t`Each visit starts with it`}</label>
        ${superuser ? html.async`<label><input type=checkbox setting=delete ${checked(settings.delete)}> ${t`Rows can be deleted`}</label>
        <label><input type=checkbox setting=copy ${checked(settings.copy)}> ${t`Rows can be copied`}</label>
        <label><input type=checkbox setting=export ${checked(settings.export)}> ${t`Export`}</label>` : ''}
        <label>${t`Detail page of a row`} (id/URL):<input setting=detail_page value="${settings.detail_page}"></label>
        ${superuser ? html.async`<label>${t`Only rows where`} (SQL):<textarea setting=where>${settings.where}</textarea></label>` : ''}
        <datalist id=dbtable-fields>${names.map((n) => html`<option value="${n}">`)}</datalist>
      </details>` : superuser ? html.async`<label>${t`Only rows where`} (SQL):<textarea setting=where>${settings.where}</textarea></label>` : ''}
      ${superuser ? html`<details class=-sqlBox><summary>SQL</summary><pre class=-sql></pre></details>` : ''}` : ''}
  </div>`;

  bindSettings(widget, ref);

  widget.on('change', '.-dbtable .-table', async (sel) => {
    if (names.length && !await dialogs.confirm(await t`Change the table? The fields are removed.`)) return sel.value = settings.table ?? '';
    await call({ do: 'table', table: sel.value });
    widget.reload();
  });

  widget.on('click', '.-dbtable .-open', async (el) => {
    const li = el.closest('li');
    if (li.querySelector('ul')) return li.querySelector('ul').remove(), el.textContent = '▸';
    el.textContent = '▾';
    li.insertAdjacentHTML('beforeend', String(await columns(el.dataset.table, li.dataset.path + '.')));
  });

  widget.on('change', '.-dbtable .-use', async (box) => {
    const path = box.closest('li').dataset.path;
    if (box.checked) await call({ do: 'add', path });
    else await call({ do: 'remove', name: names.find((n) => pathOf(n) === path) });
    widget.reload();
  });

  widget.on('click', '.-dbtable :is(.-toggle, .-field .-name)', (el) => {
    const f = el.closest('.-field'), open = f.toggleAttribute('open');
    f.querySelector('.-toggle').setAttribute('aria-expanded', open);
  });

  widget.on('click', '.-dbtable .-remove', async (btn) => {
    await call({ do: 'remove', name: btn.closest('.-field').getAttribute('itemid') });
    widget.reload();
  });

  widget.on('u2-dropzone-drop', '.-dbtable .-list', (list, e) => {
    if (!e.detail?.add) return; // the same zone fires remove+add -> react only once
    requestAnimationFrame(() =>
      ref.settings.field_order.put({ value: [...list.children].map((c) => c.getAttribute('itemid')).join(',') }));
  });

  // loaded as it opens: the SQL changes with every setting
  widget.on('click', '.-dbtable .-sqlBox > summary', async (summary) => {
    if (!summary.parentNode.open) summary.nextElementSibling.textContent = (await call({ do: 'sql' })).sql;
  });
};

export default setup();
