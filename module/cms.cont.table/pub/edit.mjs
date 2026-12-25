import { api } from '@qino/pub/api.js';
import { dom } from '@qino/pub/c1.js';
import { TableHandles } from '@qino/pub/c1/tableHandles.mjs';
import { cms, initNode } from '@qino/m/cms/pub/js/cms.js';

// Pasted tables (Word, Excel, web pages) need the cleaner (10 KB), loaded on first paste.
const FOREIGN_CONTENT = {
  tags: {H1:1,H2:1,H3:1,H4:1,H5:1,H6:1,A:1,BR:1,HR:1,P:1,B:1,STRONG:1,IMG:1,DIV:1,TABLE:1,TR:1,TD:1,TH:1,TBODY:1,THEAD:1,SPAN:1,LI:1,UL:1,OL:1},
  tagsRemove: {'O:P':1,STYLE:1,SCRIPT:1,META:1,LINK:1,TITLE:1},
  attributes: {src:1,target:1,href:1,alt:1,colspan:1,rowspan:1},
  removeEmptyElements: 1,
  removeUnusedElements: 1,
  removeNbsp: 1,
};
let cleanerLoad;
const foreignCleaner = () => cleanerLoad ??= import('@qino/pub/c1/NodeCleaner.mjs').then(({ default: NodeCleaner }) => new NodeCleaner(FOREIGN_CONTENT));

const handles = new TableHandles();
let active, pid;
document.documentElement.addEventListener('focus', e => {
  const el = e.target.closest('[qcms-mod="cont.table"] > table > * > tr > :is(td, th)');
  if (!el) return;
  active = el;
  handles.showTd(active);
  pid = cms.el.nid(active);
}, true);
document.addEventListener('blur', () => handles.hide(), true);
const ACTIONS = {
  rowRemove: () => ({do:'rowRem',      row: active.parentNode.rowIndex}),
  rowAdd:    () => ({do:'rowAddAfter', row: active.parentNode.rowIndex}),
  colRemove: () => ({do:'colRem',      col: active.cellIndex}),
  colAdd:    () => ({do:'colAddRight', col: active.cellIndex}),
};
for (const [key, data] of Object.entries(ACTIONS)) {
  handles[key].addEventListener('click', () => {
    document.activeElement.blur();
    api.cms.node(pid).api.post(data()).then(() => cms.reloadNode(pid));
  });
}

initNode('cont.table', function(el) {
  el.addEventListener('paste', e => {
    if (!e.clipboardData.types.includes('text/html')) return;
    let html = e.clipboardData.getData('text/html');
    html = html.replace(/[\s\S]*<body>/, '').replace(/<\/body>[\s\S]*/, '');
    html = html.replace('<!--StartFragment-->', '').replace('<!--EndFragment-->', '');
    const table = dom.el(html);
    if (table?.tagName !== 'TABLE') return;
    e.preventDefault(); // not working!
    setTimeout(async () => {
      const cleaner = await foreignCleaner();
      let targetTd = e.target.closest('[qcms-id] > table > * > tr > :is(td, th)');
      if (!targetTd) return;
      const startCellIndex = targetTd.cellIndex;
      for (const tbody of table.children) {
        for (const tr of tbody.children) {
          for (const td of tr.children) {
            targetTd.innerHTML = td.innerHTML;
            cleaner.cleanContents(targetTd, true);
            targetTd.dispatchEvent(new Event('blur', {bubbles:true, cancelable:true}));
            targetTd.blur();
            if (!targetTd.nextElementSibling) break;
            targetTd = targetTd.nextElementSibling;
          }
          const targetTr = targetTd.closest('table').rows[targetTd.parentNode.rowIndex + 1]; // thead → tbody too
          if (!targetTr) break;
          targetTd = targetTr.children[startCellIndex];
        }
      }
    }, 0);
  });
});
