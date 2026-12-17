import { dom } from '@qino/pub/c1.js';
import { api } from '@qino/pub/api.js';
import { ctx } from '@qino/pub/qino.js';

import { root } from './root.js';
import { onShortcut } from './shortcut.js';

const editable = globalThis.qino?.cms?.editmode !== undefined; // not available if in backend but no edit-access
function toggleEdit() {
  if (!editable) return;
  const url = new URL(location.href);
  url.searchParams.set('cms_editmode', globalThis.qino.cms.editmode?0:1);
  url.searchParams.set('cmspid', globalThis.qino.cms.requestedNodeId);
  import('@qino/pub/c1/scrollSync.mjs').then(({ default: scrollSync }) => {
    scrollSync.reevaluate(globalThis);
    const config = scrollSync.getConfig(globalThis);
    localStorage.setItem('cmsLastScrollPosition', JSON.stringify(config));
    location.href = url;
  });
}

onShortcut(key => {
  switch (key) {
    case 'e':
      toggleEdit();
      break;
    case 'd':
      api.core['ctx-settings']('core', 'dev').put({value: !ctx.dev}).then(() => location.reload());
      break;
    case 'b':
      if (globalThis.qino.cms?.beUrl != null) location.href = ctx.appUrl + globalThis.qino.cms.beUrl.replace(/^\/+/, '');
      break;
  }
});

const savedScroll = localStorage.getItem('cmsLastScrollPosition');
if (savedScroll) {
  localStorage.removeItem('cmsLastScrollPosition');
  import('@qino/pub/c1/scrollSync.mjs').then(({ default: scrollSync }) => {
    scrollSync.restoreIn(JSON.parse(savedScroll), globalThis);
  });
}

if (editable) {
  const editToggle = dom.el('<a href="" role=button style="position:fixed; z-index:2147483647; cursor:pointer" class="qgCMS_editmode_switch '+(globalThis.qino.cms.editmode?'-active':'')+' '+(ctx.dev?'-dev':'')+'" title="Edit (E)" aria-label="Edit (E)" aria-pressed="'+(globalThis.qino.cms.editmode?'true':'false')+'"><div><i></i></div></a>');
  root.append(editToggle);
  // every switch, also the panel's: the panel is a popover in the top layer and covers this one
  root.addEventListener('click', e => {
    const switc = e.target.closest?.('.qgCMS_editmode_switch');
    if (!switc) return;
    e.preventDefault();
    toggleEdit();
    switc.classList.toggle('-active');
  });
  root.addEventListener('keydown', e => {
    if (e.key !== ' ') return;
    const switc = e.target.closest?.('.qgCMS_editmode_switch');
    if (!switc) return;
    e.preventDefault();
    switc.click();
  });
}
