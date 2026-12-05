import { debounce, Eventer, dom } from '@qino/pub/c1.js';
import { api } from '@qino/pub/api.js';
import { ctx } from '@qino/pub/qino.js';
import { hee } from '@qino/pub/html.js';
import { t } from '@qino/pub/t.js';

// scoped query helpers
const find    = (el, sel) => el.querySelector(':scope '+sel);
const findAll = (el, sel) => el.querySelectorAll(':scope '+sel);

const moduleUrl = ctx.moduleUrl;
const nodeId = globalThis.qino?.cms?.nodeId;

const body = document.body;
const htmlEl = document.documentElement;

function panelEl(selector) {
  return (document.querySelector('qino-cms')?.shadowRoot || document).querySelector(selector);
}

const CmsVersViewer = function(){
  this.container = dom.el(`
    <div id=qgCms_vers tabindex=-1 class=qgCMS popover=manual>
      <div class=-preview></div>
      <div class=-control>
        <div class=-head></div>
        <ul class=-list></ul>
      </div>
      <style id=x>${css()}</style>
    </div>`
  );
  t.in('cms')`History`.then((text) => find(this.container, '.-control > .-head').textContent = text);
  this.preview = find(this.container, '.-preview');
  this.iframe1 = document.createElement('iframe');
  this.iframe2 = document.createElement('iframe');
  this.iframe1.sandbox = this.iframe2.sandbox = 'allow-same-origin allow-scripts';
  this.preview.append(this.iframe1, this.iframe2);
  find(this.container, '.-control > .-head').addEventListener('click', ()=>{
    this.hide();
  });
  this.keydownListener = e=>{
    if (e.key === 'Escape') this.hide();
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const active = find(this.container, '.-list > li.-active');
    const next = active.nextElementSibling;
    const prev = active.previousElementSibling;
    if (e.key === 'ArrowDown' && next) this.load(next.getAttribute('v'));
    if (e.key === 'ArrowUp' && prev) this.load(prev.getAttribute('v'));
  };
  this.container.addEventListener('keydown',this.keydownListener);
};
CmsVersViewer.prototype = {
  show: function(pid){
    this.pid = pid;
    this.initialScrolltop = htmlEl.scrollTop || body.scrollTop;
    body.append(this.container);
    if (!this.container.matches(':popover-open')) this.container.showPopover();
    if (innerWidth < 900) {
      this.container.webkitRequestFullscreen?.();
      this.container.requestFullscreen?.();
    }
    this.container.focus()
    this.container.style.pointerEvents = 'none';
    setTimeout(()=> { this.container.style.pointerEvents = ''; } ,900)
    body.style.overflow = htmlEl.style.overflow = 'hidden';
    api['cms.versions'].node(pid).get().then(rows=>{
      let activeRow = null;
      const list = find(this.container, '.-list');
      list.innerHTML = '';
      rows.forEach(row=>{
        const li = dom.el(
          `<li v=${row.vers}><div class=-date>${relativeDate(row.time)}</div><div class=-usr>${hee(row.usr)}</div>`
        );
        find(li, '.-date').title = exactDate.format(row.time*1000);
        li.addEventListener('mouseover',()=>{
          if (activeRow === row.vers) return;
          activeRow = row.vers;
          this.load(row.vers);
        });
        list.prepend(li);
      });
      rows.length && this.load(rows.at(-1).vers);
    });
  },
  hide: function(){
    this.container.remove();
    body.style.overflow = htmlEl.style.overflow = '';
    htmlEl.scrollTop = body.scrollTop = this.initialScrolltop;
  },
  // immediate ui feedback, the frame itself follows debounced
  load: function(vers){
    vers = parseInt(vers);
    for (const li of findAll(this.container, '.-list > li')) {
      const active = li.getAttribute('v') == vers;
      li.classList.toggle('-active', active);
      li.classList.toggle('-loading', active);
    }
    this.preview.classList.add('-loading');
    this.loadFrame(vers);
  },
  loadFrame: debounce(function(vers){
    let scrollTop = this.initialScrolltop;
    const old = find(this.preview, 'iframe.-shown'); // always load into the hidden frame
    if (old) {
      const doc = old.contentWindow.document;
      if (doc.body) scrollTop = doc.documentElement.scrollTop || doc.body.scrollTop;
    }
    const frame = this.activeIframe = old === this.iframe1 ? this.iframe2 : this.iframe1;

    const src = new URL(location.href);
    src.hash = '';
    src.searchParams.append('cms_versions_log',vers+1)
    src.searchParams.append('cms_versions_page',this.pid)
    src.searchParams.append('cms_noFrontend','1');
    frame.src = src;

    const li = find(this.container, `.-list > li[v="${vers}"]`);

    frame.onload = ()=>{
      if (frame !== this.activeIframe) return; // superseded by a newer hover
      this.preview.classList.remove('-loading');
      old?.classList.remove('-shown');
      frame.classList.add('-shown');
      marked = ''; // new document, previous highlight is gone with it
      const doc = frame.contentWindow.document;
      doc.addEventListener('keydown', this.keydownListener);
      const ready = ()=>{
        if (!doc.body) return;
        // force instant scroll on every element/container (page sets scroll-behavior:smooth)
        const style = doc.createElement('style');
        style.textContent = '*{scroll-behavior:auto !important}';
        doc.head.append(style);
        doc.documentElement.scrollTop = doc.body.scrollTop = scrollTop;
        const els = doc.querySelectorAll('[qcms-id="'+this.pid+'"]');
        let el;
        for (el of els) el.style.outline = '3px solid red';
        el?.scrollIntoView();
      }
      doc.readyState === 'loading' ? doc.addEventListener('DOMContentLoaded',ready) : ready();
      li.classList.remove('-loading');
    };
    this.trigger('before-load', {vers});
  }, {min:200, max:5000}),
};
Object.assign(CmsVersViewer.prototype, Eventer);

/* create viewer */
const viewer = new CmsVersViewer();

/* more */
const more = dom.el(`
  <div class=-more>
    <button class=-compareActive>Compare with current</button>
    <button class=-reactivate>Restore this version</button>
    <div class=-txt></div>
  </div>`);
const pointer = dom.el('<i class=-pointer></i>');
find(viewer.container, '.-control').append(more, pointer);
viewer.on('before-load',function(e){
  const li = find(this.container, `.-list > li[v="${e.vers}"]`);
  const pos = li.getBoundingClientRect();
  let top = pos.top;
  pointer.style.transform = `translateY(${top}px) rotate(45deg)`;
  top = Math.min(top, innerHeight - 260);
  more.style.transform = `translateY(${top}px)`;
  find(more, '.-txt').innerHTML = 'please wait...';
  api['cms.versions'].log(e.vers).get().then(data => {
    const date = new Date(data.time * 1000);
    const details = find(more, '.-txt');
    details.innerHTML = data.messages.join('');
    const text = (className, value) => {
      const row = document.createElement('div');
      row.className = className;
      row.textContent = String(value);
      details.append(row);
      return row;
    };
    text('-date', exactDate.format(date));
    text('-usr', data.usr);
    text('-device', `${data.browser} | ${data.ip}`);
  });
  find(more, '.-reactivate').onclick = () => {
    body.style.opacity = 0.3;
    api['cms.versions']['publish-node'].post({ pid: Number(viewer.pid), options: {fromLog:e.vers+1} }).then(() => {
      location.href = location.href.replace(/#.*$/,'');
    });
  };
  find(more, '.-compareActive').onclick = async () => {
    const { comparer } = await import('./comparer.mjs');
    comparer.compare(viewer.pid, {
      fromLog: e.vers+1,
      fromText: find(li, '.-date').innerHTML,
      toText: 'current',
      accept(){ find(more, '.-reactivate').onclick(); },
      acceptText:'Restore this version',
    });
  };
});
// highlight marked elements in the preview via one stylesheet, so clearing is just emptying it
let marked = '';
function setMark(selector){
  if (selector === marked) return;
  marked = selector;
  const win = find(viewer.preview, 'iframe.-shown')?.contentWindow;
  const doc = win?.document;
  if (!doc?.head) return;
  const style = doc.getElementById('qgCms_vers_mark') ||
    doc.head.appendChild(Object.assign(doc.createElement('style'), {id:'qgCms_vers_mark'}));
  style.textContent = selector ? `${selector}{outline:10px dotted red !important}` : ''; // beats the inline outline of the current node
  const el = selector && doc.querySelector(selector);
  if (!el) return;
  el.scrollIntoView({ behavior:'smooth', block:'start' });
  win.scrollBy(-100,-100);
}
more.addEventListener('mouseover', e => setMark(e.target.closest?.('[mark]')?.getAttribute('mark') || ''));
more.addEventListener('mouseleave', () => setMark(''));

/* ui */
document.addEventListener('keydown',e=>{
  const target = e.composedPath()[0]; // real element even inside shadow DOM (e.target would be the host)
  if (target.getRootNode() !== document) return; // from shadow DOM = a component (tree/panel/…) owns the key
  if (target.isContentEditable || target.form !== undefined) return; // inputs/contenteditable in the light DOM (page content)
  if (e.shiftKey || e.metaKey || e.altKey || e.ctrlKey) return;
  if (e.code === 'KeyH') {
    viewer.show(nodeId);
    e.preventDefault();
  }
});

cms.contextMenueContent.addItem(t.in('cms')`History`, {
  icon: moduleUrl+'cms.versions/pub/undo.svg',
  selector: '[qcms-edit], #qgCmsContPosMenu',
  onshow() {
    this.activePid = cms.contPos.active.pid;
    this.disabled = !cms.contPos.active.el.hasAttribute('qcms-edit');
  },
  onclick() {
    viewer.show(this.activePid);
  }
});

// frontend integration
const sidebarItem = dom.el(`
  <div class=-item itemid=history>
    <div class=-title>
      <div class=-text></div>
    </div>
  </div>`);
t.in('cms')`History`.then((text) => sidebarItem.querySelector('.-text').textContent = text); // a panel title: the cms namespace
panelEl('#qgCmsFrontend1 > .-sidebar > [itemid="more"], #panel > .-sidebar > [itemid="more"]')?.after(sidebarItem)
sidebarItem.addEventListener('mousedown', e=>{
  e.stopPropagation();
  viewer.show(nodeId)
});


const locale = document.documentElement.lang || navigator.language;
const relativeFormat = new Intl.RelativeTimeFormat(locale, {numeric:'auto'});
const exactDate = new Intl.DateTimeFormat(locale, {dateStyle:'medium', timeStyle:'medium'});
const RELATIVE_UNITS = [[60, 'second'], [60, 'minute'], [24, 'hour'], [30, 'day'], [12, 'month'], [Infinity, 'year']];
function relativeDate(timestamp) {
  let value = timestamp - Date.now()/1000;
  for (const [limit, unit] of RELATIVE_UNITS) {
    if (Math.abs(value) < limit) return relativeFormat.format(Math.round(value), unit);
    value /= limit;
  }
}

function css(){
  return `
#qgCms_vers {
  display:flex;
  position:fixed;
  inset:0;
  width:auto; height:auto;       /* override [popover] UA fit-content */
  margin:0; border:0; padding:0; /* reset [popover] UA box */
  overflow:visible;              /* reset [popover] UA overflow:auto */
  background:var(--color-bg);

  > .-control {
    position:relative;
    display:flex;
    flex-flow:column;
    border:1px solid var(--color-area);
    border-width:0 1px;
    flex:0 1 auto;
    min-width:160px;
  }
  .-head {
    -webkit-tap-highlight-color:rgba(0, 0, 0, 0);
    background-color:rgb(60, 60, 60);
    color:#fff;
    cursor:pointer;
    font-size:16px;
    padding:12.8px 19.2px 11.2px 10px;

    &:after {
      font-family:'Material Icons';
      content:'close';
      position:absolute;
      right:.8em;
      border-left:1px solid;
      padding-left:10px;
      transition:opacity .2s;
    }
  }
  .-list {
    flex:1 1 auto;
    overflow:auto;
    display:block;
    margin:0;
    padding:0;

    > li {
      display:block;
      background:var(--color-bg);
      border-top:1px solid var(--color-area);
      padding:5px 10px;
      position:relative;

      &:hover, &.-active { color:var(--cms-color); }
      &.-loading:after {
        content:"|";
        position:absolute;
        color:currentColor;
        top:5px;
        right:10px;
        animation:spin .5s linear infinite;
      }
    }
    .-date { font-size:1.2em; }
    .-usr {
      white-space:nowrap;
      overflow:hidden;
      text-overflow:ellipsis;
      width:140px;
    }
  }
  > .-preview {
    flex:100 1 auto;
    position:relative;
    background:#000;
    z-index:0;

    &:before {
      content:" ";
      position:absolute;
      inset:0 0 auto;
      height:3px;
      background-color:white;
      transform:translateX(-100%);
      transition:transform .5s linear;
      will-change:transform;
    }
    &.-loading:before { transform:translateX(0); }
    > iframe {
      position:absolute;
      inset:3px 0 0;
      width:100%;
      height:100%;
      border:0;
      opacity:0;
      transition:opacity .4s linear;
      background-color:#fff;
      will-change:opacity;
    }
    > iframe.-shown { opacity:1; z-index:1; }
    /* fade the outgoing version out quickly, so loading is visible */
    &.-loading > iframe.-shown { opacity:.15; transition-duration:.15s; }
  }
  .-more {
    position:absolute;
    right:100%;
    top:0;
    padding:20px;
    background:var(--color-text);
    color:var(--color-bg);         /* inverted: dark on light and the other way round */
    line-height:1.8;
    min-height:80px;
    min-width:220px;
    z-index:4;
    opacity:0;
    visibility:hidden;
    transition:opacity .3s, visibility .3s;
    will-change:transform, opacity;

    > button {
      margin-bottom:8px;
      width:100%;

      &:hover {
        color:var(--color-text);
        background:var(--color-bg);
      }
    }
    .-txt {
      max-height:170px;
      overflow:auto;

      > [mark] {
        padding:.3125rem 0 .3125rem .5rem;
        margin:.5rem 0;
        border-left:1px solid;
        background:color-mix(in srgb, currentColor 15%, transparent);
        cursor:default;
      }
    }
    .-date:before, .-usr:before, .-device:before {
      font-family:'Material Icons';
      padding-right:7px;
    }
    .-date:before { content:'schedule'; }
    .-usr:before { content:'person'; }
    .-device:before { content:'devices'; }
  }
  .-pointer {
    position:absolute;
    top:15px;
    left:-6px;
    width:12px;
    height:12px;
    background:var(--color-text);
    transform:rotate(45deg);
    opacity:0;
    transition:opacity .3s, visibility .3s;
    will-change:transform, opacity;
  }
  .-control:hover {
    > .-more, > .-pointer {
      opacity:1;
      visibility:visible;
    }
  }
}
@keyframes spin { to { transform:rotate(360deg); } }
`;
}
