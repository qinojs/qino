// Blocks the others added, moved, deleted or set differently: rendered anew, as soon as that
// disturbs nobody here.
import { api } from '@qino/pub/api.js';

import { swap } from './swap.js';

const WAIT_MS = 300; // changes come in bursts: a move also sorts the neighbours
const BUSY_MS = 1000;

const find = (id) => [...document.querySelectorAll(`[qcms-id="${Number(id)}"]`)];
const holderOf = (el) => Number(el.parentElement?.closest('[qcms-id]')?.getAttribute('qcms-id'));

/** `isBusy(el)`: someone works in it, it waits. `onPage`: the page itself changed. */
export function blocks({ pageId, isBusy, onPage, onDone }) {
  const pending = new Set(); // ids of nodes to render
  const travelling = new Set(); // ids of moved blocks
  const waits = (id) => find(id).some(isBusy);
  let timer;

  async function render() {
    timer = 0;
    const ready = [...pending].filter((id) => !waits(id));
    await Promise.all(ready.map(async (id) => {
      pending.delete(id);
      const html = await api.cms.node(id).html.get().catch(() => null); // gone, or no longer allowed
      if (html === null) return;
      if (waits(id)) return pending.add(id);
      for (const el of find(id)) swap(el, html, travelling);
    }));
    if (ready.length) onDone();
    if (pending.size) timer ||= setTimeout(render, BUSY_MS);
    else travelling.clear();
  }

  /** A moved, new or deleted block concerns what holds it: before and after. */
  return ({ id, parent, moved }) => {
    for (const node of moved ? [parent, ...find(id).map(holderOf)] : [id]) {
      if (node === pageId) onPage();
      else if (node && find(node).length) pending.add(node);
    }
    if (moved && parent) travelling.add(id); // without a parent it only makes room
    if (pending.size) timer ||= setTimeout(render, WAIT_MS);
  };
}
