// Three-way merge of two edits of the same text. Pure functions, no DOM.

/** Above this many compared pairs a middle part counts as replaced as a whole. */
const MAX_CELLS = 4e6;

/** Html as tags, entities, words, spaces and single other characters: what is never cut apart. */
export const tokens = (html) => html.match(/<[^>]*>|&[#\w]+;|[\p{L}\p{N}\p{M}]+|\s+|[^]/gu) ?? [];

/** What turns list `a` into `b`: [{ from, to, put }], `from`/`to` in `a`, `put` what stands there in `b`. */
export function diff(a, b) {
  let start = 0, endA = a.length, endB = b.length;
  while (start < endA && start < endB && a[start] === b[start]) start++;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  if (start === endA && start === endB) return [];
  const n = endA - start, m = endB - start, width = m + 1;
  if (!n || !m || n * m > MAX_CELLS) return settle(a, [{ from: start, to: endA, put: b.slice(start, endB) }]);

  // longest common subsequence of the rest, from the end
  const common = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      common[i * width + j] = a[start + i] === b[start + j]
        ? common[(i + 1) * width + j + 1] + 1
        : Math.max(common[(i + 1) * width + j], common[i * width + j + 1]);
    }
  }
  const changes = [];
  let i = 0, j = 0, open;
  while (i < n || j < m) {
    if (i < n && j < m && a[start + i] === b[start + j]) { i++; j++; open = null; continue; }
    if (!open) changes.push(open = { from: start + i, to: start + i, put: [] });
    if (j >= m || (i < n && common[(i + 1) * width + j] >= common[i * width + j + 1])) open.to = start + ++i;
    else open.put.push(b[start + j++]);
  }
  return settle(a, changes);
}

/** "x x" from "x": added before or after? Always as late as possible, so two diffs of the same edit agree. */
function settle(a, changes) {
  changes.forEach((change, i) => {
    const { put } = change, end = changes[i + 1]?.from ?? a.length;
    const added = change.from === change.to;
    while (change.to < end && (added ? put[0] === a[change.to] : !put.length && a[change.from] === a[change.to])) {
      if (added) put.push(put.shift());
      change.from++;
      change.to++;
    }
  });
  return changes;
}

const apply = (base, changes, from, to) => {
  const out = [];
  for (const change of changes) {
    out.push(...base.slice(from, change.from), ...change.put);
    from = change.to;
  }
  return [...out, ...base.slice(from, to)];
};

/** Both edits of `base` in one text. Where they changed the same words, `mine` stays and `conflict` is true. */
export function merge(base, mine, theirs) {
  if (mine === theirs || theirs === base) return { value: mine, conflict: false };
  if (mine === base) return { value: theirs, conflict: false };
  const list = tokens(base);
  const a = diff(list, tokens(mine)), b = diff(list, tokens(theirs));
  const out = [];
  let at = 0, conflict = false;
  while (a.length || b.length) {
    // a group: changes of either side that touch each other
    const from = Math.min(a[0]?.from ?? Infinity, b[0]?.from ?? Infinity);
    const ours = [], others = [];
    let to = from;
    for (let grown = true; grown;) {
      grown = false;
      for (const [source, group] of [[a, ours], [b, others]]) {
        while (source.length && source[0].from <= to) {
          group.push(source.shift());
          to = Math.max(to, group.at(-1).to);
          grown = true;
        }
      }
    }
    out.push(...list.slice(at, from));
    at = to;
    const my = apply(list, ours, from, to), their = apply(list, others, from, to);
    if (!others.length || (from === to && startsWith(my, their))) out.push(...my);
    else if (!ours.length || (from === to && startsWith(their, my))) out.push(...their);
    else if (my.join("") === their.join("")) out.push(...my);
    else if (from === to) out.push(...their, ...my); // both only added something here
    else { out.push(...my); conflict = true; }
  }
  const value = [...out, ...list.slice(at)].join("");
  return balanced(value) || !balanced(mine) ? { value, conflict } : { value: mine, conflict: true };
}

const startsWith = (list, start) => start.every((token, i) => token === list[i]);

const VOID = /^<(?:area|br|col|embed|hr|img|input|link|source|track|wbr)\b/i;

/** Does every tag close in order? Two sound texts can merge into one that doesn't. */
export function balanced(html) {
  const open = [];
  for (const [tag, close, name] of html.matchAll(/<(\/?)([a-z][\w-]*)[^>]*>/gi)) {
    if (close) { if (open.pop() !== name.toLowerCase()) return false; }
    else if (!VOID.test(tag)) open.push(name.toLowerCase());
  }
  return !open.length;
}

/** Where a caret at `offset` in the old text belongs after `changes` of its characters. */
export function moved(offset, changes) {
  let shift = 0;
  for (const { from, to, put } of changes) {
    if (from >= offset) break;
    if (to >= offset) return Math.min(offset + shift, from + shift + put.length);
    shift += put.length - (to - from);
  }
  return offset + shift;
}
