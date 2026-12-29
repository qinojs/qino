// A few words between those who are on the page right now. The server forgets them after a while.
import { t as all } from '@qino/pub/t.js';

import { find, langOf } from './field.js';
import { goTo, root, show } from './presence.js';

const t = all.in('cms.collaborate');
const SEEN = 'cms.collaborate.seen.' + globalThis.qino.cms?.nodeId; // per tab: a reload doesn't open the chat again
const EXCERPT = 24;

const chat = root.querySelector('.-chat'), log = root.querySelector('.-log'), toggle = root.querySelector('.-toggle');
const form = root.querySelector('form'), input = form.querySelector('input');
let about = null; // the text the user came from
let others = false, last = 0;

function open(yes) {
  chat.hidden = !yes;
  toggle.ariaExpanded = String(yes);
  if (yes) log.scrollTop = log.scrollHeight;
  refresh();
}

function refresh() {
  toggle.hidden = !others && chat.hidden;
  show();
}

/** Without others there is nobody to write to; what was said stays readable while the chat is open. */
export function setOthers(yes) {
  others = yes;
  form.hidden = !yes;
  refresh();
}

export async function showMessages(messages) {
  const newest = messages.at(-1)?.id ?? 0;
  if (newest === last) return; // just a reconnect
  last = newest;
  const you = await t`You`;
  if (newest !== last) return;
  log.replaceChildren(...messages.map(({ name, value, text, lang, mine }) => {
    const line = document.createElement('p'), who = document.createElement('b');
    who.textContent = (mine ? you : name) + ': ';
    line.append(who, value);
    const el = text ? find(text, lang)[0] : null;
    if (el) {
      const link = document.createElement('button');
      link.type = 'button';
      const words = (el.value ?? el.innerText).trim().replace(/\s+/g, ' ');
      link.textContent = '↳ ' + (words.length > EXCERPT ? words.slice(0, EXCERPT) + '…' : words);
      link.addEventListener('click', () => goTo(el));
      line.append(' ', link);
    }
    return line;
  }));
  const isNew = messages.some(({ id, mine }) => !mine && id > Number(sessionStorage.getItem(SEEN)));
  sessionStorage.setItem(SEEN, newest);
  if (isNew || !chat.hidden) open(true);
}

/** `send({ value, text, lang })` resolves once the server has it. */
export function listenTo(send) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = input.value.trim();
    if (!value) return;
    input.value = '';
    try { await send({ value, text: 0, lang: '', ...about }); }
    catch { input.value ||= value; } // not lost: it can be sent again
  });
}

toggle.addEventListener('click', () => {
  open(chat.hidden);
  if (!chat.hidden && !form.hidden) input.focus();
});

// Coming straight from a text, the message is about it.
root.querySelector('.-bar').addEventListener('focusin', async (e) => {
  const from = e.relatedTarget;
  if (root.contains(from)) return;
  const el = from?.closest?.('[cmstxt]');
  about = el ? { text: Number(el.getAttribute('cmstxt')), lang: langOf(el) } : null;
  input.placeholder = await (about ? t`Message about this text` : t`Message`);
});

toggle.textContent = await t`Message`;
form.querySelector('button').textContent = await t`Send`;
input.ariaLabel = await t`Message`;
input.placeholder = await t`Message`;
log.ariaLabel = await t`Messages`;
