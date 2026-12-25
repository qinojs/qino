/* The files of a node's module (the site's and the module's own), plus its app settings. */
import './sets.js'; // <settings-editor>
import { html } from '@qino/pub/html.js';
import { api } from '@qino/pub/api.js';
import { ctx } from '@qino/pub/qino.js';
import { t } from '../../js/t.js';

export const lazy = true;
export const css = `
.-files { display:flex; flex-flow:wrap; margin:calc(var(--rem) * -.125); }
.-files > [scope] { margin:calc(var(--rem) * .125); flex:1 1 auto; }
.-files table { width:100%; }
.-files .-create { width:100%; }
.-files .-remove { cursor:pointer; padding-left:0; }
`;

const SCOPES = [['data', 'Custom Files'], ['app', 'App Files']];

export default async function (widget, { node, dialogs, signal }) {
  const ref = api['cms.frontend'].files(node.id);
  const list = await ref.get({}, { signal });

  const row = (file) => html.async`<tr itemid="${file.path}">
    <td>${file.editor ? html`<a href="${file.editor}" target="${encodeURIComponent(file.path)}">${file.name}</a>` : file.name}
    <td>${new Date(file.mtime).toLocaleDateString()}
    <td class=-remove><button type=button class=u2-unstyle aria-label="${t`delete`}"><u2-ico inline icon=delete aria-hidden=true>✕</u2-ico></button>`;

  await widget.html`<div class=-files>
    ${SCOPES.map(([scope, title]) => html.async`<details open scope=${scope}>
      <summary><span class=-title>${title}</span></summary>
      <div class=-content>
        <table class="u2-table -NoSideGaps">
          <tr><th colspan=3><input class=-create placeholder=create aria-label=create>
          ${list[scope].map(row)}
        </table>
      </div>
    </details>`)}
  </div>
  ${list.settings
    ? html`<details open>
      <summary><span class=-title>Global Settings</span></summary>
      <div class=-content><settings-editor source="${ctx.appUrl}api/core/settings/${list.settings}"></settings-editor></div>
    </details>`
    : ''}`;

  const scopeOf = (inner) => inner.closest('[scope]').getAttribute('scope');
  widget.on('keyup', '.-create', (inp, e) => {
    if (e.key !== 'Enter' || !inp.value) return;
    ref.post({ in: scopeOf(inp), path: inp.value }).then(() => widget.reload());
  });
  widget.on('click', '.-remove', async (td) => {
    if (!await dialogs.confirm(t`Really delete this file?`)) return;
    await ref.delete({ in: scopeOf(td), path: td.closest('tr').getAttribute('itemid') });
    widget.reload();
  });
}
