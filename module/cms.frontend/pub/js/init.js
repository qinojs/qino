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
    sessionStorage.setItem('cmsLastScrollPosition', JSON.stringify(config));
    location.href = url;
  });
}

/** The switch, for the page and the panel (which can slide away, so both are needed). */
export function editSwitch(cls = '') {
  const on = !!globalThis.qino.cms.editmode;
  return dom.el(`<a href="" role=button class="qgCMS_editmode_switch ${on ? '-active' : ''} ${cls}" title="Edit (E)" aria-label="Edit (E)" aria-pressed=${on}><div><i></i></div></a>`);
}

// the way to the other side: from the website to the backend and back
const beUrl = globalThis.qino.cms?.beUrl;
const beHref = beUrl != null && ctx.appUrl + beUrl.replace(/^\/+/, '');
if (beHref) {
  const link = dom.el('<a class=qgCMS_be_link></a>');
  link.href = beHref;
  link.textContent = globalThis.qino.cms.beText;
  link.title = link.textContent + ' (B)';
  root.append(link);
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
      if (beHref) location.href = beHref;
      break;
  }
});

const savedScroll = sessionStorage.getItem('cmsLastScrollPosition');
if (savedScroll) {
  sessionStorage.removeItem('cmsLastScrollPosition');
  import('@qino/pub/c1/scrollSync.mjs').then(({ default: scrollSync }) => {
    scrollSync.restoreIn(JSON.parse(savedScroll), globalThis);
  });
}

if (editable) {
  root.host.classList.toggle('-dev', !!ctx.dev); // marks every switch, also the panel's
  const editToggle = editSwitch();
  editToggle.style.cssText = 'position:fixed; z-index:2147483647; cursor:pointer';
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
