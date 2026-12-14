/* SEO widget: title and description of a page. */
import { api } from '@qino/pub/api.js';
import { unhee } from '@qino/pub/html.js';
import { t } from '../../js/t.js';

export const css = `
.-seo :invalid, .-seo .-invalid.-invalid { border-bottom-color:var(--red); }
.-seo input, .-seo textarea { display:block; width:100%; }
.-seo textarea { height:calc(var(--rem) * 2.8125); }
`;

export default async function (widget, { node, signal }) {
  const ref = api.cms.node(node.id);
  const texts = await ref.texts.get({ values: true, names: '_title,_description' }, { signal }); // ids + values in one request, creates missing ones
  const title = texts?._title ?? {}, descr = texts?._description ?? {};

  widget.head = t`SEO`;
  widget.badge = descr.value?.trim() ? '' : '!'; // same data as the body — no second round-trip

  await widget.html`<div class=-seo>
    <label>${t`Title`}:
    <input cmstxt=${title.id} value="${unhee(title.value)}" required pattern=".{10,55}" maxlength=100
           placeholder="${t`max. 55 characters`}"></label>
    <label>${t`Description`}:
    <textarea class=-desc cmstxt=${descr.id} required pattern=".{60,156}" maxlength=220
              placeholder="${t`max. 156 characters`}" rows=4>${unhee(descr.value)}</textarea></label>
  </div>`;

  const check = (d) => {
    const invalid = !/^.{60,156}$/.test(d.value);
    d.classList.toggle('-invalid', invalid);
    d.setAttribute('aria-invalid', String(invalid));
  };
  widget.on('input', '.-desc', (d) => { check(d); widget.badge = d.value.trim() ? '' : '!'; });
  check(widget.querySelector('.-desc'));
}
