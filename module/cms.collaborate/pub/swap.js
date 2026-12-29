// Puts the new html of a node in place so that one sees what happens: a moved block travels to its
// new place, a new one opens up, a deleted one folds away. Nothing jumps.
import { diff } from './merge.js';

const TIMING = { duration: 400, easing: 'ease-in-out' };
const TRAVEL = { ...TIMING, duration: 700 };
const HELD = { boxSizing: 'border-box', overflow: 'clip', minHeight: 0 };
const FOLDED = { ...HELD, height: 0, marginBlockStart: 0, marginBlockEnd: 0, paddingBlock: 0, borderBlockWidth: 0, opacity: 0 };

const calm = matchMedia('(prefers-reduced-motion: reduce)');

const idOf = (el) => el.getAttribute('qcms-id');
const blocksIn = (el) => [...el.querySelectorAll('[qcms-id]')].filter((block) => block.parentElement.closest('[qcms-id]') === el);

/** `moved`: ids of the blocks that were moved; the others just make room. */
export function swap(old, html, moved) {
  if (calm.matches) return void (old.outerHTML = html);

  const height = old.offsetHeight, before = blocksIn(old);
  const heights = new Map(before.map((block) => [block, block.offsetHeight]));
  const places = new Map(before.map((block) => [idOf(block), block.getBoundingClientRect()]));
  // not by a template: that parses <noscript> differently, and images take their html from it
  old.insertAdjacentHTML('afterend', html);
  let el = old.nextElementSibling;
  while (el && idOf(el) !== idOf(old)) el = el.nextElementSibling;
  old.remove();
  if (!el) return;
  const now = blocksIn(el);
  const changes = diff(before.map(idOf), now.map(idOf));
  if (!changes.length) {
    if (el.offsetHeight !== height) el.animate([{ ...HELD, height: height + 'px' }, { ...HELD, height: el.offsetHeight + 'px' }], TIMING);
    return;
  }

  const staying = now.filter((block) => places.has(idOf(block)));
  const sorted = before.map(idOf).filter((id) => staying.some((block) => idOf(block) === id));
  if (staying.some((block, i) => idOf(block) !== sorted[i])) {
    return staying.forEach((block) => travel(block, places.get(idOf(block)), moved.has(Number(idOf(block)))));
  }

  const come = [], go = [];
  let shift = 0;
  for (const { from, to, put } of changes) {
    const at = from + shift;
    come.push(...now.slice(at, at + put.length));
    for (const block of before.slice(from, to)) {
      now[at] ? now[at].before(block) : now[at - 1] ? now[at - 1].after(block) : el.append(block);
      go.push(block);
    }
    shift += put.length - (to - from);
  }
  // all measured before anything moves
  const closing = go.map((block) => [block, [open(block, heights.get(block)), folded(block)]]);
  const opening = come.map((block) => [block, [folded(block), open(block, block.offsetHeight)]]);
  for (const [block, frames] of opening) block.animate(frames, TIMING);
  for (const [block, frames] of closing) {
    disarm(block);
    block.animate(frames, TIMING).finished.catch(() => {}).then(() => block.remove());
  }
}

function travel(el, from, leads) {
  const to = el.getBoundingClientRect();
  const x = from.left - to.left, y = from.top - to.top;
  if (!x && !y) return;
  const css = el.style.cssText;
  if (leads) {
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
    // blurred: it passes over the others, whatever the colors of the page
    Object.assign(el.style, { zIndex: 1, outline: '2px solid var(--cms-color, #36c)', backdropFilter: 'blur(.5rem)' });
  }
  el.animate({ translate: [`${x}px ${y}px`, '0 0'] }, TRAVEL).finished.catch(() => {}).then(() => el.style.cssText = css);
}

const open = (el, height) => fit(el, { ...HELD, height: height + 'px' }, {});
const folded = (el) => fit(el, FOLDED, { display: 'none' });

/** `style`, with the margin that keeps what follows where it is with `like`: margins collapse differently, gaps stay. */
function fit(el, style, like) {
  const at = positionAfter(el), css = el.style.cssText;
  const measure = (style) => {
    Object.assign(el.style, style);
    const { marginBlockStart, marginBlockEnd } = getComputedStyle(el);
    const result = [at(), parseFloat(marginBlockEnd) || 0, marginBlockStart];
    el.style.cssText = css;
    return result;
  };
  const [goal] = measure(like), [is, margin, marginBlockStart] = measure(style);
  return { ...style, marginBlockStart, marginBlockEnd: margin + goal - is + 'px' };
}

/** Reads the top of what follows `el`, or the end of what holds it. */
function positionAfter(el) {
  for (let node = el; node && node !== document.body; node = node.parentElement) {
    for (let next = node.nextElementSibling; next; next = next.nextElementSibling) {
      if (next.checkVisibility()) return () => next.getBoundingClientRect().top;
    }
  }
  return () => el.parentElement.getBoundingClientRect().bottom;
}

/** A block that is gone is only to look at: no node, no text field. */
function disarm(block) {
  for (const el of [block, ...block.querySelectorAll('*')]) {
    for (const name of ['qcms-id', 'qcms-mod', 'qcms-edit', 'cmstxt', 'contenteditable', 'id']) el.removeAttribute(name);
  }
  block.inert = true;
}
