// Keeps the open page in step with the other editors. The server sends every saved text in the
// order it was written; `base` is the last of them a field has seen, and what the user typed since
// is merged with what the others saved.
import { api } from '@qino/pub/api.js';
import { ctx } from '@qino/pub/qino.js';

import { blocks } from './blocks.js';
import { listenTo, setOthers, showMessages } from './chat.js';
import { find, langOf, normal, pageLang, read, write } from './field.js';
import { merge } from './merge.js';
import { showConflict, showPeople, showStale } from './presence.js';

const RETRY_MS = 5000;
/** How long to wait for the editor who overwrote a change unseen to save both merged. */
const HOLD_MS = 6000;
/** A field typed in is saved by then, whatever became of the answer. */
const SAVED_MS = 10_000;

const { cms: { nodeId } = {}, 'cms.collaborate': { since } = {} } = globalThis.qino;
const client = crypto.getRandomValues(new Uint32Array(3)).join('-');
const fields = new Map(); // "text:lang" → { base, seq, typed, composing, waiting, held }
let seen = since;

const stateOf = (id, lang) => fields.getOrInsertComputed(id + ':' + lang, () => ({ base: null, seq: 0, typed: false }));
const fieldOf = (e) => {
  const el = e.composedPath()[0];
  return el.nodeType === 1 && el.hasAttribute('cmstxt') && ('value' in el || el.isContentEditable) ? el : null;
};
const stateOfField = (el) => stateOf(Number(el.getAttribute('cmstxt')), langOf(el));

// ─── what the user does ──────────────────────────────────────────────────────

let current = { text: 0, lang: '' }, told = '0', company = false;

/** Tell the others which text is being edited; alone on the site there is nobody to tell. */
function tell() {
  const key = current.text + current.lang;
  if (!company || told === key) return;
  told = key;
  api['cms.collaborate'].editing.put({ client, ...current }).catch(() => told = ''); // the stream is just reconnecting
}

document.addEventListener('focusin', (e) => {
  const el = fieldOf(e);
  if (!el) return;
  const field = stateOfField(el);
  if (!field.typed) field.base = read(el);
  current = { text: Number(el.getAttribute('cmstxt')), lang: langOf(el) };
  tell();
});
document.addEventListener('focusout', (e) => {
  if (!fieldOf(e)) return;
  current = { text: 0, lang: '' };
  setTimeout(tell); // going to the next field is one step
});
document.addEventListener('input', (e) => {
  const el = fieldOf(e);
  if (el) Object.assign(stateOfField(el), { typed: true, typedAt: Date.now() });
}, true);
document.addEventListener('compositionstart', (e) => {
  const el = fieldOf(e);
  if (el) stateOfField(el).composing = true;
});
document.addEventListener('compositionend', (e) => {
  const el = fieldOf(e);
  if (!el) return;
  const field = stateOfField(el), { waiting = [] } = field;
  field.composing = false;
  field.waiting = [];
  setTimeout(() => waiting.forEach(receive)); // after the browser put the text in
});

// Without a stream nothing says that a save arrived, but its answer does.
api.on('PUT cms/txt/:id', ({ params: { id }, input }) => {
  if (stream?.readyState === EventSource.OPEN) return;
  const field = fields.get(id + ':' + (input.lang || pageLang));
  if (field) field.base = normal(input.value);
});

// ─── what the others do ──────────────────────────────────────────────────────

function receive(message) {
  const { id, lang, seq, by, name } = message;
  const field = stateOf(id, lang);
  if (field.composing) return void (field.waiting ??= []).push(message);
  clearTimeout(field.held);
  const els = find(id, lang);
  if (!els.length) return;
  const el = els.find((el) => el.matches(':focus')) ?? els[0];
  const value = normal(message.value), mine = read(el);

  if (by === client) { // my own save, now I know its place in the order
    Object.assign(field, { base: value, seq });
    if (mine === value) field.typed = false;
    return;
  }
  // Written without knowing the change before it: its author gets that one now and saves both.
  if (message.seen < field.seq) {
    field.held = setTimeout(() => receive({ ...message, seen: undefined }), HOLD_MS);
    return;
  }
  field.seq = seq;
  if (!field.typed) {
    field.base = value;
    return els.forEach((el) => write(el, value));
  }
  if (field.base === null || value === field.base) return; // changed by a script: what it started from is unknown
  const { value: both, conflict } = merge(field.base, mine, value);
  field.base = value;
  els.forEach((el) => write(el, both));
  if (both === value) field.typed = false;
  else el.dispatchEvent(new Event('input', { bubbles: true, composed: true })); // cms.js saves it
  if (conflict) showConflict(name);
}

let people = []; // the others on this page
const elsewhere = new Map(); // client → who edits a text on another page

const unsaved = (el) => {
  const { typed, typedAt } = stateOfField(el);
  return typed && Date.now() - typedAt < SAVED_MS;
};

const handlers = {
  text: receive,
  node: blocks({
    pageId: nodeId,
    isBusy: (el) => el.matches(':focus-within') || globalThis.cms?.contPos?.moving || [...el.querySelectorAll('[cmstxt]')].some(unsaved),
    onPage: showStale,
    onDone: () => showPeople(people, elsewhere.values()), // the frames belong to the old elements
  }),
  stale: showStale,
  messages: ({ messages }) => showMessages(messages),
  people({ people: all }) {
    people = all.filter((person) => person.client !== client);
    showPeople(people, elsewhere.values());
    setOthers(people.length > 0);
  },
  elsewhere(person) {
    person.text ? elsewhere.set(person.client, person) : elsewhere.delete(person.client);
    showPeople(people, elsewhere.values());
  },
  company({ others }) {
    company = others;
    if (!others) told = '0';
    tell();
  },
};

// ─── the connection ──────────────────────────────────────────────────────────

let stream, retry;

function connect() {
  clearTimeout(retry);
  if (document.hidden || stream) return;
  const url = new URL(`api/cms.collaborate/node/${nodeId}/stream`, location.origin + ctx.appUrl);
  url.searchParams.set('client', client);
  url.searchParams.set('since', seen);
  stream = new EventSource(url);
  stream.onmessage = (e) => {
    const message = JSON.parse(e.data);
    if (message.seq) seen = message.seq;
    api.headers['x-qino-collaborate'] = `${client};${seen}`;
    handlers[message.type]?.(message);
  };
  stream.onerror = () => {
    told = '0'; // the server forgets who edits what
    if (stream?.readyState !== EventSource.CLOSED) return; // reconnects by itself
    disconnect();
    retry = setTimeout(connect, RETRY_MS);
  };
}

function disconnect() {
  clearTimeout(retry);
  stream?.close();
  stream = null;
  told = '0';
  company = false;
  people = [];
  elsewhere.clear();
  showPeople([], []);
  setOthers(false);
}

listenTo((message) => api['cms.collaborate'].message.post({ client, ...message }));

// A hidden tab gives its connection back: browsers allow only a few per site without http/2.
document.addEventListener('visibilitychange', () => document.hidden ? disconnect() : connect());
addEventListener('pagehide', disconnect);
addEventListener('pageshow', connect);
connect();
