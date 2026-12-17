import { dom } from '@qino/pub/c1.js';
import { ctx } from '@qino/pub/qino.js';
import { SelectorObserver } from '@qino/u2/js/SelectorObserver/SelectorObserver.js';
import { t } from '@qino/pub/t.js';

const moduleUrl = ctx.moduleUrl;
const nodeId = globalThis.qino?.cms?.nodeId;

const show = (pid) => import('./viewer.mjs').then(({ viewer }) => viewer.show(pid));

/* ui */
document.addEventListener('keydown',e=>{
  const target = e.composedPath()[0]; // real element even inside shadow DOM (e.target would be the host)
  if (target.getRootNode() !== document) return; // from shadow DOM = a component (tree/panel/…) owns the key
  if (target.isContentEditable || target.form !== undefined) return; // inputs/contenteditable in the light DOM (page content)
  if (e.shiftKey || e.metaKey || e.altKey || e.ctrlKey) return;
  if (e.code === 'KeyH') {
    show(nodeId);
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
    show(this.activePid);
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
// the panel may still be loading its texts
customElements.whenDefined('qino-cms').then(() => {
  const root = document.querySelector('qino-cms')?.shadowRoot;
  if (root) new SelectorObserver({ on: more => more.after(sidebarItem) }).observe('#panel > .-sidebar > [itemid=more]', { root });
});
sidebarItem.addEventListener('mousedown', e=>{
  e.stopPropagation();
  show(nodeId)
});
