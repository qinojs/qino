/* When a node is online. Each edge is either inherited (null), unlimited (0) or a moment. */
import { html } from '@qino/pub/html.js';
import { api } from '@qino/pub/api.js';
import { t } from '../../js/t.js';

export const css = `
.-onlineTime > div { display:flex; flex-wrap:wrap; align-items:baseline; margin:calc(var(--rem) * .5) 0; }
.-onlineTime .-label { flex:0 1 8em; }
`;

// unix seconds ↔ the local-time string a datetime-local input speaks
const toLocal = (ts) => new Date((ts - new Date(ts * 1000).getTimezoneOffset() * 60) * 1000).toISOString().slice(0, 16);
const toTs = (v) => String(Math.floor(Date.parse(v) / 1000));

export default async function (widget, { node, signal }) {
  const ref = api.cms.node(node.id);
  const vs = await ref.get({}, { signal });
  const edges = [['onlineStart', t`from`], ['onlineEnd', t`until`]];

  widget.head = t`Schedule`;
  widget.badge = vs.online ? '' : '!';

  const edge = (field, label) => html.async`<div>
    <div class=-label>${t`visible`} ${label}:</div>
    <u2-buttongroup data-edge=${field}>
      <button class=-always aria-pressed=${vs[field] === 0} ${vs[field] === 0 ? 'disabled' : ''}>${t`unlimited`}</button>
      <button class=-inherit aria-pressed=${vs[field] === null} ${vs[field] === null ? 'disabled' : ''}>${t`inherited`}</button>
      ${vs[field] ? html.async`<input type=datetime-local value="${toLocal(vs[field])}" aria-label="${t`visible`} ${label}" required>` : html.async`<button class=-now>${t`scheduled`}</button>`}
    </u2-buttongroup>
  </div>`;

  await widget.html`<div class=-onlineTime>${edges.map(([f, l]) => edge(f, l))}</div>`;

  // the panel reloads on PATCH onlineStart/onlineEnd
  const set = (inner, value) => ref.patch({ [inner.closest('[data-edge]').dataset.edge]: value });
  widget.on('click', '.-always', (b) => set(b, '0'));
  widget.on('click', '.-inherit', (b) => set(b, ''));
  widget.on('click', '.-now', (b) => set(b, String(Math.ceil(Date.now() / 1000))));
  widget.on('focusout', 'input', (i) => i.value && set(i, toTs(i.value))); // blur does not bubble
}
