/* The page tree with its legend. The tree engine itself lives in tree.js; this mounts it. */
import { api } from '@qino/pub/api.js';
import { unhee } from '@qino/pub/html.js';
import { t } from '../../js/t.js';

export default async function (widget, { node, dialogs, signal }) {
  const showContents = !!cms.panel.state.has('tree_show_c')?.get({ silent: true });
  // the tree engine loads alongside the data, not after it
  const [data, vs, { cmsTreeInit }] = await Promise.all([
    // open the branch down to what the panel is on — a content block, not just its page
    api.cms.tree.get({ filter: showContents ? '*' : 'p', expandTo: node.id }, { signal }),
    api.cms.node(node.id).get({}, { signal }),
    import('../tree.js'),
  ]);

  widget.head = t`Structure`;
  const addLabel = (title) => t`New subpage of "${unhee(title)}"`; // titles are html

  await widget.html`<div class=-standalone style="margin-bottom:2em">
    <header class="u2-flex -Between">
      <h3>${t`Structure`}</h3>
      <input id=page-add type=text style="width:50%"
             placeholder="${addLabel(vs.title)}"
             aria-label="${addLabel(vs.title)}"
             title="${t`The new page will be created as a subpage of the selected page. Press Enter to create the page`}">
    </header>
    <div id=tree></div>
  </div>
  <div class=-standalone>
    <h3>${t`Legend`}</h3>
    <table class="u2-table -NoSideGaps -noborder" style="--u2-Gap:calc(var(--rem) * .4); width:auto; line-height:1">
      <tr><td><span class=-access-0 style="font-size:1.7em" aria-hidden=true>&#x2B24;</span><td>${t`No permission`}
      <tr><td><span class=-access-1 style="font-size:1.7em" aria-hidden=true>&#x2B24;</span><td>${t`View page`}
      <tr><td><span class=-access-2 style="font-size:1.7em" aria-hidden=true>&#x2B24;</span><td>${t`Edit page`}
      <tr><td><span class=-access-3 style="font-size:1.7em" aria-hidden=true>&#x2B24;</span><td>${t`Edit page and manage permissions`}
      <tr><td style="text-align:center"><span style="font-family:'Material Icons';font-size:1.7em" aria-hidden=true>lock</span><td>${t`The page is not publicly accessible`}
      <tr><td style="text-align:center"><span style="font-family:'Material Icons';font-size:1.7em" aria-hidden=true>schedule</span><td>${t`The page is scheduled and currently not online`}
    </table>
  </div>`;

  await cmsTreeInit(data);

  const inp = widget.querySelector('#page-add');
  const add = () => {
    const title = inp.value.trim();
    title && cms.Tree.addPage(title);
    inp.value = '';
  };
  widget.on('focusout', '#page-add', async (i) => {
    if (i.value && await dialogs.confirm(t`Create page "${i.value}"?`)) add();
  });
  widget.on('keydown', '#page-add', (i, e) => {
    if (e.key === 'Enter') add();
    if (e.key === 'Escape') { i.value = ''; i.blur(); }
  });
  // the new page becomes a child of whatever is selected, so the placeholder follows the selection
  cms.Tree.onActivate = async (n) => {
    inp.placeholder = inp.ariaLabel = await addLabel(n.data.title);
  };
}
