// A text field of the page: read it, and change it without disturbing who is typing in it.
import { unhee } from '@qino/pub/html.js';

import { diff, moved } from './merge.js';

const HIGHLIGHT = 'cms-collaborate-change';
const HIGHLIGHT_MS = 5000;

export const pageLang = document.documentElement.lang;
export const langOf = (el) => el.getAttribute('cmslang') || pageLang;

const isForm = (el) => 'value' in el;
const words = (text) => text.match(/[\p{L}\p{N}\p{M}]+|[^]/gu) ?? [];

/** Html as the browser writes it, so texts from the server and from the page compare. */
export function normal(html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.innerHTML;
}

/** The html of a field, from an input too. */
export const read = (el) => isForm(el) ? normal(el.value) : el.innerHTML;

/** All elements showing a text, also those in open shadow roots (dialogs of the frontend). */
export function find(id, lang, root = document) {
  const roots = [root, document.querySelector('qino-cms')?.shadowRoot].filter(Boolean);
  return roots.flatMap((root) => [...root.querySelectorAll(`[cmstxt="${Number(id)}"]`)]).filter((el) => langOf(el) === lang);
}

/** Show `html`; the caret stays at its letters and what is new lights up for a moment. */
export function write(el, html) {
  if (read(el) === html) return;
  if (isForm(el)) {
    const { selectionStart: start, selectionEnd: end, value } = el;
    el.value = unhee(html);
    if (start == null || !el.matches(':focus')) return;
    const changes = diff([...value], [...el.value]);
    return el.setSelectionRange(moved(start, changes), moved(end, changes));
  }
  const before = el.textContent;
  const selection = el.matches(':focus') ? getSelection() : null;
  const carets = selection?.rangeCount && el.contains(selection.anchorNode) && el.contains(selection.focusNode)
    ? [offsetOf(el, selection.anchorNode, selection.anchorOffset), offsetOf(el, selection.focusNode, selection.focusOffset)] : null;
  replace(el, html);
  const changes = inCharacters(words(before), words(el.textContent));
  if (carets) selection.setBaseAndExtent(...pointAt(el, moved(carets[0], changes)), ...pointAt(el, moved(carets[1], changes)));
  highlight(el, changes);
}

/** Replace only the child nodes that differ: images don't reload, untouched nodes stay the same objects. */
function replace(el, html) {
  const template = document.createElement('template');
  template.innerHTML = html;
  const old = [...el.childNodes], next = [...template.content.childNodes];
  while (old.length && next.length && old[0].isEqualNode(next[0])) { old.shift(); next.shift(); }
  while (old.length && next.length && old.at(-1).isEqualNode(next.at(-1))) { old.pop(); next.pop(); }
  const mark = document.createComment('');
  old.length ? old[0].before(mark) : next.length && insertionPoint(el, template.content.childNodes, next)(mark);
  for (const node of old) node.remove();
  if (mark.parentNode) mark.replaceWith(...next);
}

// nothing was removed: the new nodes go behind as many nodes as precede them in the new html
const insertionPoint = (el, all, next) => (mark) => el.insertBefore(mark, el.childNodes[[...all].indexOf(next[0])] ?? null);

/** The changes from list `a` to list `b`, counted in characters. */
function inCharacters(a, b) {
  const at = [0];
  for (const word of a) at.push(at.at(-1) + word.length);
  return diff(a, b).map(({ from, to, put }) => ({ from: at[from], to: at[to], put: put.join('') }));
}

function offsetOf(el, node, offset) {
  const range = document.createRange();
  range.setStart(el, 0);
  range.setEnd(node, offset);
  return range.toString().length;
}

/** [node, offset] of a character. */
function pointAt(el, offset) {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node, last;
  while (node = walker.nextNode()) {
    if (offset <= node.length) return [node, offset];
    offset -= node.length;
    last = node;
  }
  return last ? [last, last.length] : [el, 0];
}

// Painted by the browser, not part of the html: it can never be saved with the text.
function highlight(el, changes) {
  if (!globalThis.CSS?.highlights || el.getRootNode() !== document) return;
  const ranges = [];
  let shift = 0;
  for (const { from, to, put } of changes) {
    if (put.length) {
      const range = document.createRange();
      range.setStart(...pointAt(el, from + shift));
      range.setEnd(...pointAt(el, from + shift + put.length));
      ranges.push(range);
    }
    shift += put.length - (to - from);
  }
  const all = CSS.highlights.get(HIGHLIGHT) ?? new Highlight();
  CSS.highlights.set(HIGHLIGHT, all);
  for (const range of ranges) all.add(range);
  setTimeout(() => ranges.forEach((range) => all.delete(range)), HIGHLIGHT_MS);
}
