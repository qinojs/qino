import { Eventer, dom } from '@qino/pub/c1.js';
import Placer from '@qino/pub/c1/Placer.mjs';
import { api } from '@qino/pub/api.js';
import { t } from '../js/t.js';

import { qgfileUpload } from '../../../cms/pub/js/fileHelpers.mjs';
import { root } from '../js/root.js';

import './contextMenu.js';
import './ddConts.js';
import './dropPaste.js';

// The editor is loaded in parallel, so panel and block tools work while it loads.
import('./rte.js');

const nodeId = globalThis.qino?.cms?.nodeId;
const LEAVE_DELAY = 150; // ms a block stays marked after the pointer leaves it: time to reach its menu

root.host.addStyle('cms.frontend/pub/inline/chrome.css');
cms.dialogs = root;

/** Buttons a host adds to the content menu; `show(contPos)` decides visibility per marked content. */
export const contMenuButtons = [];

cms.contPos = function(el) {
  if (el.cmsContPos) return el.cmsContPos;
  if (!(this instanceof cms.contPos)) return new cms.contPos(el);
  el.cmsContPos = this;

  this.el = el;
  this.pid = el.getAttribute('qcms-id'); // used
  el.addEventListener('mouseleave',this.unmarkDelay.bind(this));
};
Object.assign(cms.contPos, Eventer);

cms.contPos.prototype = {
  isDraggable() {
    if (this.el.classList.contains('-draggable')) return true;
    const p = this.el.parentNode;
    return p.hasAttribute('qcms-edit') && p.hasAttribute('qcms-drop');
  },
  mark(e) {
    const _ = cms.contPos;
    e?.stopPropagation(); // nested
    const open = !_.moving && menu.matches(':popover-open');
    // already marked and shown: every mouseover inside the block lands here
    if (_.active === this && open) return clearTimeout(_.outTimer);
    // into the parent: the menu sits there, above the block — reaching it in time keeps the block
    if (e?.type === 'mouseover' && open && this.el.contains(_.active?.el)) {
      clearTimeout(_.outTimer);
      _.outTimer = setTimeout(() => this.mark(), LEAVE_DELAY);
      return;
    }
    _.active?.unmark();
    //_.active && _.active.unmark();
    if (_.moving || _.active === this /*|| this.el.classList.contains('qgCMS-dropTarget')*/) { _.active = null; return; }
    _.active = this;
    this.el.classList.add('qgCmsMarked');
    _.trigger('mark', this);
  },
  unmark() {
    const _ = cms.contPos;
    clearTimeout(_.outTimer);
    if (!_.active) return;
    _.active.el.classList.remove('qgCmsMarked');
    _.active = null;
    _.trigger('unmark', this);
  },
  unmarkDelay() {
    clearTimeout(cms.contPos.outTimer);
    cms.contPos.outTimer = setTimeout(this.unmark.bind(this), LEAVE_DELAY);
  },
};
cms.contPos.moving = null;
cms.contPos.active = null;

function contMarkListener(e) {
  if (e.target.nodeType !== 1) return; // firefox on dragenter
  const target = e.target.closest('[qcms-edit]');
  target && cms.contPos(target).mark(e);
}
document.addEventListener('mouseover',contMarkListener);
document.addEventListener('dragenter',contMarkListener);
document.addEventListener('mousedown',contMarkListener);

cms.cont = function(id) {
  if (cms.cont.all[id]) return cms.cont.all[id];
  if (!(this instanceof cms.cont)) return new cms.cont(id);
  cms.cont.all[id] = this;
  this.id = id;
};
Object.assign(cms.cont, Eventer);

cms.cont.prototype = {
  upload(file, complete, replace) {
    const event = { ...Eventer };
    event.pid = this.id;
    event.File = file;
    qgfileUpload(file, 'cmsPageFile', {
      url: location.pathname+'?cmspid='+this.id+'&replace='+encodeURIComponent(replace||''),
      progress: e => event.trigger('progress', e),
      complete: res => {
        res = JSON.parse(res);
        res.error && cms.dialogs.alert(res.error);
        complete && setTimeout(() => complete(res), 700); // firefox problem?
        event.trigger('complete', res);
      },
    });
    cms.cont.trigger('upload', event);
  },
  async addPosition(){
    const res = await api.cms.node(this.id).html.get();
    loadCallback({ html: res });
  }
};
cms.cont.all = {};
cms.cont.add = mod => api.cms.node(nodeId).contents.post({ module: mod }).then(loadCallback);

function loadCallback(res){
  setTimeout(async ()=>{ // html possibility has content-script that needs header-script to be executed first
    const html = typeof res.html === 'string' ? res.html : res.id ? await api.cms.node(res.id).html.get() : '';
    const el = dom.el(html);
    if (!el) return console.warn('cms.cont.add: no html', res);
    cms.contPos(el);
    cms.contPos.dd.start(el);
    el.style.top = '130px';
    el.style.left = '130px';
  });
}

/* element menu */
const p = cms.contPos;
const menu = dom.el(
  '<div id=qgCmsContPosMenu popover=manual>'+
  '  <div class=-drag title=Move aria-label=Move>'+
  '    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden=true><path d="M11 18c0 1.1-.9 2-2 2s-2-.9-2-2s.9-2 2-2s2 .9 2 2zm-2-8c-1.1 0-2 .9-2 2s.9 2 2 2s2-.9 2-2s-.9-2-2-2zm0-6c-1.1 0-2 .9-2 2s.9 2 2 2s2-.9 2-2s-.9-2-2-2zm6 4c1.1 0 2-.9 2-2s-.9-2-2-2s-2 .9-2 2s.9 2 2 2zm0 2c-1.1 0-2 .9-2 2s.9 2 2 2s2-.9 2-2s-.9-2-2-2zm0 6c-1.1 0-2 .9-2 2s.9 2 2 2s2-.9 2-2s-.9-2-2-2z"></path></svg>'+
  '  </div>'+
  '  <div class=-mod  title=Module></div>'+
  '</div>');
root.append(menu);
menu.drag = menu.querySelector('.-drag');
menu.mod  = menu.querySelector('.-mod');
// mouseover, not mouseenter: Chrome sends a stray mouseleave + mouseover while the pointer rests on
// the menu, and only the mouseover tells the block to stay
menu.addEventListener('mouseover', e => p.active?.mark(e) )
menu.addEventListener('mouseleave', e => p.active?.unmarkDelay(e) )
menu.addEventListener('click',     e => e.stopPropagation() );
menu.addEventListener('mousedown', e => e.stopPropagation() );

const trash = dom.el(
  '<div id=qgCmsContTrash popover=manual aria-hidden=true>'+
  '  <svg width="50" height="60" viewBox="0 -5 26 30" aria-hidden=true>'+
  '    <path class="-lis" d="M18.902 1.194h-1.21C17.368.494 16.66 0 15.843 0H9.727c-.818 0-1.525.493-1.85 1.194h-1.21c-2.242 0-4.076 1.835-4.076 4.078H22.98c0-2.242-1.833-4.078-4.076-4.078z"/>'+
  '    <path d="M3.83 21.988c0 1.97 1.612 3.582 3.583 3.582H18.16c1.97 0 3.58-1.612 3.58-3.582V6.466H3.83v15.522zm12.537-11.94c0-.66.535-1.194 1.194-1.194s1.194.535 1.194 1.194v11.94c0 .66-.534 1.193-1.193 1.193s-1.193-.534-1.193-1.192v-11.94zm-4.775 0c0-.66.534-1.194 1.194-1.194s1.194.535 1.194 1.194v11.94c0 .66-.534 1.193-1.194 1.193s-1.194-.534-1.194-1.192v-11.94zm-4.777 0c0-.66.534-1.194 1.193-1.194.66 0 1.194.535 1.194 1.194v11.94c0 .66-.534 1.193-1.194 1.193-.66 0-1.193-.534-1.193-1.192v-11.94z"/>'+
  '  </svg>'+
  '</div>');
root.append(trash);

/* drag drop */
const dd = new cms.contDrag();
p.dd = dd;

// An open sidebar covers the drop targets, so the panel hides while a block is dragged (new or
// moved) and comes back afterwards. Tied to the drag, not to block creation, so blocks added in
// place (lists, bots) don't move the panel.
let sidebarBefore = null;

dd.on('start',e=>{
  const el = e.target;
  dd.targets = [...document.querySelectorAll('[qcms-drop][qcms-edit]'), trash]; // trash lives in the cms shadow root
  document.querySelectorAll('[qcms-drop]').forEach(el=>el.classList.add('dropTarget'))
  p.moving = true;
  menu.togglePopover(false);
  sidebarBefore = cms.panel?.sidebar.value || null;
  if (sidebarBefore) cms.panel.sidebar.set('');
  el.classList.add('-moving');
  trash.classList.add('-dropTarget');
  trash.togglePopover(true);
})
dd.on('change', e => trash.classList.toggle('-full', e.target.id === 'qgCmsContTrash'));
dd.on('stop',el=>{
  document.querySelectorAll('[qcms-drop]').forEach(el=>el.classList.remove('dropTarget'))
  p.moving = null;
  el.classList.remove('-moving');
  if (!cms.el.nid(el.parentNode)) { // trash
    api.cms.node(cms.el.nid(el)).delete();
  } else {
    const next = el.nextElementSibling ? cms.el.nid(el.nextElementSibling) : null;
    api.cms.node(cms.el.nid(el.parentNode))["insert-before"].put({ id: String(cms.el.nid(el)), before: next ? String(next) : undefined });
  }
  trash.classList.remove('-dropTarget');
  trash.togglePopover(false);
  // Restore what was open (e.g. the picker, to add more blocks).
  if (sidebarBefore) cms.panel?.sidebar.set(sidebarBefore);
  sidebarBefore = null;
})

let startX, startY, ddEl;
function move(e) {
  if (e.ctrlKey) {
    const pid = cms.el.nid(ddEl);
    api.cms.node(pid).copy.post().then(({ id }) => {
      cms.cont(id).addPosition();
    });
  } else {
    if (Math.max( Math.abs(startX-e.clientX), Math.abs(startY-e.clientY) ) < 6) return;
    dd.start(ddEl, e);
  }
  up();
}
function up() {
  document.removeEventListener('mousemove', move);
  document.removeEventListener('mouseup', up);
}
menu.addEventListener('mousedown', e=>{
  if (!p.active?.isDraggable()) return;
  ddEl   = p.active.el;
  startX = e.clientX;
  startY = e.clientY;
  document.addEventListener('mousemove', move);
  document.addEventListener('mouseup', up);
  e.preventDefault();
})
//let placer = new c1.Placer(menu, {x:'prepend',y:'before', margin:{top:-.4,left:4,bottom:1,right:0} });/* firefox: top:-.4 */
const placer = new Placer(menu, {x:'prepend',y:'before', margin:{top:1,left:4,bottom:1,right:0} });
p.on('mark', obj=>{
  menu.togglePopover(true);
  const isDraggable = obj.isDraggable(),
  mod = obj.el.getAttribute('qcms-mod') ?? '';
  placer.follow(obj.el);

  menu.mod.textContent = mod.replace(/^cont\./,'');
  menu.mod.title = mod+' ('+obj.pid+')';
  menu.drag.style.display = isDraggable ? 'block' : 'none';
  for (const btn of contMenuButtons) {
    if (btn.el.parentNode !== menu) menu.prepend(btn.el); // a new dom.el is still in its template fragment
    btn.el.style.display = btn.show(obj) ? 'block' : 'none';
  }
  menu.style.cursor = (isDraggable?'move':'default');

  if (obj.el.hasAttribute('qcms-offline')) {
    menu.mod.insertAdjacentHTML('beforeend', '<span role=img aria-label=offline style="animation:qgcms_fadeInOut .4s linear alternate infinite; font-family:\'Material Icons\'; font-size:1.2em; line-height:.2; display:inline-block; margin-left:.5em">schedule</span>')
  }
  menu.style.backgroundColor = getComputedStyle(obj.el)['outline-color'];
});

p.on('unmark', () => menu.togglePopover(false) );

// The pointer may already be on a block at load: no mouseover follows, and :hover comes a few frames later.
setTimeout(() => {
  const el = [...document.querySelectorAll('[qcms-edit]:hover')].pop(); // innermost, document order
  el && cms.contPos(el).mark();
}, 100);

setTimeout(() => document.activeElement.blur());
globalThis.qino?.cms?.clipboard && import('./clipboard.js').then(({ default: clipboard }) => clipboard(globalThis.qino.cms.clipboard));

cms.console = {
  // a t`` text is a promise: shown once translated, not first in English
  async show(msg, type) {
    msg = await msg;
    const el = this.el();
    el.togglePopover(true);
    el.classList.add('-active');
    el.dataset.type = type;
    el.ariaLive = type === 'error' ? 'assertive' : 'polite';
    el.firstElementChild.textContent = msg;
    clearTimeout(this.timeout);
    this.timeout = setTimeout(()=>el.classList.remove('-active'), 2200);
    setTimeout(()=>el.classList.add('-new')   , 1);
    setTimeout(()=>el.classList.remove('-new'), 100);
  },
  el() {
    let el = root.getElementById('cmsConsole');
    if (!el) root.append(el = dom.el('<div id=cmsConsole class=qgCMS popover=manual role=status aria-live=polite><div class=-msg></div></div>'));
    return el;
  }
};

api.addEventListener('error', ({ detail }) => cms.console.show(detail.error?.message || t`API call failed`, 'error'));

/** A modal with a title line and buttons — c1's dialog shape, on u2's modal. */
export const dialog = (title,body,buttons) =>
  root.modal({
    body: (title ? '<p>'+title+'</p>' : '') + body,
    buttons,
  });

api.on('PUT cms/txt/:id', ({ value }) => {
  if (value?.changed) cms.console.show(t`The text has been saved.`, 'info');
});

api.on('PUT|PATCH|DELETE cms/node/:id/*', ({ params: { id } }) => {
  cms.reloadNode(id);
});

// The pattern above needs a segment after the id, so the node's own routes are listed separately.
// Not DELETE: the node is gone.
api.on('PATCH cms/node/:id', ({ params: { id } }) => {
  cms.reloadNode(id);
});

if (!('customElementRegistry' in ShadowRoot.prototype)) import('../js/browserCheck.js');
