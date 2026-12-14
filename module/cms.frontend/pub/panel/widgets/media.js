/* Files of a node: upload, replace, reorder, delete. */
import { html } from '@qino/pub/html.js';
import { api } from '@qino/pub/api.js';
import { t } from '../../js/t.js';
import { ctx } from '@qino/pub/qino.js';

export const css = `
/* fixed: the columns keep their declared width whatever the preview measures */
.-media .-list { width:100%; table-layout:fixed; }
.-media td { height:calc(var(--rem) * 3.8); vertical-align:middle; } /* room for the slot line, present or not */
/* no button around the preview: that breaks dragging the image into a text field */
.-media .-preview { position:relative; width:calc(var(--rem) * 5.4); cursor:pointer; }
.-media .-preview > :not(.-hint) { display:block; width:100%; height:calc(var(--rem) * 3.4); object-fit:contain; background:var(--color-area); }
/* what a click does, over the faded file on hover, always on an empty slot; the pointer passes, so it still drags */
.-media .-hint { position:absolute; inset:0; display:none; place-content:center; justify-items:center; font-size:.7em; line-height:1.4; pointer-events:none; }
.-media .-preview:hover > img { opacity:.25; }
.-media .-preview:is(:hover, .-empty) > .-hint { display:grid; }
.-media .-link { white-space:nowrap; }
.-media .-link > a { display:block; overflow:hidden; text-overflow:ellipsis; }
.-media .-slot { font-size:calc(var(--rem) * .7); color:#999; font-style:italic; }
.-media .-size { width:calc(var(--rem) * 5); text-align:right; white-space:nowrap; }
/* u2 sizes icons in rem — use our own size instead. Full selector to beat .-styled's padding. */
.-media .-list > * > tr > :is(.-handle, .-delete) {
  width:calc(var(--rem) * 1.7); padding-inline:0; text-align:center; --size:calc(var(--rem) * 1.4); }
.-media .-handle { cursor:n-resize; }
.-media .-delete { cursor:pointer; }
.-media .-tools { display:flex; flex-wrap:wrap; gap:.5em; margin-bottom:.8em; }
.-media .-foot { text-align:right; }
`;

const kb = (size) => size ? Math.round(size / 1024) + ' KB' : '';

const preview = (file) => file.placeholder ? html`<span></span>` : file.thumb
  ? html`<img src="${file.thumb}" alt="" draggable=true ${file.ext === 'svg' ? 'height=40' : ''}>`
  : html`<svg viewBox="0 0 70 40" aria-hidden=true><rect width=70 height=40 fill="var(--cms-color)"></rect>
      <text x=35 y=24 fill=#fff text-anchor=middle>${file.ext}</text></svg>`;

// dynamic: draghandle pulls a cdn dependency that `deno check --all` cannot follow
const dnd = () => Promise.all([
  import('@qino/u2/attr/dropzone/dropzone.js'),
  import('@qino/u2/attr/draghandle/draghandle.js'),
]);

export default async function (widget, { node, dialogs, signal }) {
  const ref = api.cms.node(node.id);
  const [files] = await Promise.all([
    ref.files.get({ thumb: 'small' }, { signal }).then((f) => Object.entries(f ?? {})),
    dnd(),
  ]);
  const real = files.filter(([, f]) => !f.placeholder);

  widget.head = t`Files`;
  widget.badge = real.length;

  const row = ([slot, file]) => html.async`<tr itemid="${slot}" draggable>
    <td class="-preview ${file.placeholder ? '-empty' : ''}" ${file.placeholder ? '' : html.async`title="${t`Drag into a text to insert it`}"`}>${preview(file)}<span class=-hint><u2-ico icon=upload aria-hidden=true>⤒</u2-ico>${file.placeholder ? t`upload` : t`replace`}</span>
    <td class=-link>${file.placeholder
      // an empty slot by its name: "background" Placeholder
      ? html.async`${slot[0] === '_' ? '' : `"${slot}" `}${t`Placeholder`}`
      : html`<a href="${file.url}" target=_blank title="${file.name}">${file.name}</a>${slot[0] === '_' ? '' : html`<div class=-slot>(${slot})</div>`}`
    }
    <td class=-size>${kb(file.size)}
    <td class=-handle u2-draghandle><u2-ico icon=drag_indicator aria-hidden=true>⠿</u2-ico>
    <td class=-delete><button type=button class=u2-unstyle title="${t`delete`}" aria-label="${t`delete`}"><u2-ico icon=delete aria-hidden=true>✕</u2-ico></button>`;

  await widget.html`<div class=-media>
    <div class=-tools>
      <button type=button class=-upload>${t`upload`}</button>
      ${files.length > 1 ? html.async`
        <select class=-sort aria-label="${t`sort by...`}">
          <option value>${t`sort by...`}
          <option value=name>${t`Name`}
          <option value=name_reverse>${t`Name reversed`}
          <option value=date>${t`Date`}
          <option value=reverse>${t`reverse`}
        </select>
        <select class=-purge aria-label="${t`delete...`}">
          <option value>${t`delete...`}
          <option value=double>${t`duplicates`}
          <option value=all>${t`all`}
        </select>` : ''}
    </div>
    ${files.length
      ? html.async`<table class="-list u2-table -NoSideGaps"><tbody u2-dropzone>${files.map(row)}</tbody></table>
        ${real.length ? html.async`<div class=-foot>${real.length} ${t`Files`} |
          <a target=_blank href="${ctx.appUrl}?cms_nodeFilesZip=${node.id}">Download ZIP</a></div>` : ''}`
      : t`No files available`}
  </div>`;

  // multipart with progress, large images scaled down in the browser (see cms.cont.upload)
  const upload = (list, slot) => { for (const f of list) cms.cont(node.id).upload(f, () => widget.reload(), slot); };
  const pick = (multiple) => new Promise((ok) => {
    const inp = Object.assign(document.createElement('input'), { type: 'file', multiple });
    inp.addEventListener('change', () => ok(inp.files), { once: true });
    inp.addEventListener('cancel', () => ok([]), { once: true });
    inp.click();
  });

  widget.on('click', '.-upload', async () => upload(await pick(true)));
  widget.on('click', '.-preview', async (td) => {
    const slot = td.closest('tr').getAttribute('itemid');
    // a module may replace this — cms.filebrowser offers its file library
    if (cms.replaceFile) return cms.replaceFile(node.id, slot);
    upload(await pick(false), slot);
  });
  widget.on('click', '.-delete', async (td) => {
    if (await dialogs.confirm(t`Really delete this file?`)) ref.file(td.closest('tr').getAttribute('itemid')).delete();
  });
  widget.on('change', '.-sort', (sel) => sel.value && ref.files.order.post({ by: sel.value }).then(() => widget.reload()));
  widget.on('change', '.-purge', async (sel) => {
    if (sel.value === 'double') await ref.files.doubles.delete();
    if (sel.value === 'all' && await dialogs.confirm(t`Really delete all files?`)) await ref.files.all.delete();
  });
  widget.on('u2-dropzone-drop', 'tbody', (body, e) => {
    if (!e.detail?.add) return; // the same zone fires remove+add -> react only once
    requestAnimationFrame(() => ref.files.put({ sort: [...body.children].map((r) => r.getAttribute('itemid')) }));
  });
}
