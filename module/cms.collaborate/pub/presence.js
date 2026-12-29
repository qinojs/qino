// Shows who else is on the page and what they edit. Lives in an own shadow root, so nothing of it
// ends up in a saved text and the styles of the site don't reach it.
import { Placer } from '@qino/u2/js/Placer/Placer.js';
import { t as all } from '@qino/pub/t.js';

import { find } from './field.js';

const NOTICE_MS = 12000;
const EDITING = 'cms-collaborate-editing'; // on the page's elements, see main.css

const t = all.in('cms.collaborate');
const host = document.createElement('div');
export const root = host.attachShadow({ mode: 'open' });
root.innerHTML = `<style>
  :host { all:initial; }
  * { box-sizing:border-box; font:inherit; color:inherit; }
  [hidden] { display:none !important; }
  .-bar, .-label {
    position:fixed; z-index:2147483000; border-radius:.25rem;
    font:.8125rem/1.4 system-ui,sans-serif; color:#fff; background:var(--cms-color,#36c);
  }
  .-bar { inset:.5rem auto auto 50%; translate:-50%; max-width:min(24rem,calc(100vw - 2rem)); padding:.375rem .625rem; }
  .-people { display:flex; flex-wrap:wrap; gap:.25rem .5rem; margin:0; padding:0; list-style:none; }
  .-label { pointer-events:none; padding:0 .375rem; white-space:nowrap; }
  button { padding:0; border:0; background:none; cursor:pointer; text-decoration:underline; }
  button:focus-visible { outline:.125rem solid; outline-offset:.125rem; }
  p { margin:0; }
  .-head { display:flex; gap:1rem; justify-content:space-between; }
  .-log { max-height:min(16rem,40vh); overflow:auto; overflow-wrap:anywhere; margin-block:.375rem; }
  .-log p { white-space:pre-line; }
  .-log b { font-weight:600; }
  form { display:flex; gap:.5rem; }
  input { flex:1 1 auto; min-width:12rem; padding:.125rem .375rem; border:0; border-radius:.25rem; color:#000; background:#fff; }
</style>
<div class=-bar hidden>
  <div class=-head><ul class=-people></ul><button type=button class=-toggle aria-expanded=false aria-controls=chat></button></div>
  <p class=-notice role=status></p>
  <div class=-chat id=chat hidden>
    <div class=-log role=log tabindex=0></div>
    <form><input autocomplete=off maxlength=2000><button></button></form>
  </div>
</div>`;
document.body.append(host);

const bar = root.querySelector('.-bar'), list = root.querySelector('.-people'), notice = root.querySelector('.-notice');
const chat = root.querySelector('.-chat');
const labels = new Map(); // client → { el, label, placer }

/** The bar is there as long as it says something. */
export const show = () => bar.hidden = !list.childElementCount && !notice.childNodes.length && chat.hidden;

export const goTo = (el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' });

/** `people`: the others on the page, `elsewhere`: who edits a text on another page, which may stand here too.
 *  Both as [{ client, name, text, lang }], the latter with the title of the `page`. */
export async function showPeople(people, elsewhere) {
  for (const [client, { el, label, placer }] of labels) {
    placer.unfollow();
    label.remove();
    el.classList.remove(EDITING);
    labels.delete(client);
  }
  list.replaceChildren(...people.map((person) => {
    const el = person.text ? find(person.text, person.lang)[0] : null;
    if (el) follow(person, el);
    const item = document.createElement('li');
    const name = item.appendChild(document.createElement(el ? 'button' : 'span'));
    name.textContent = person.name;
    if (el) name.addEventListener('click', () => goTo(el));
    return item;
  }));
  for (const person of elsewhere) {
    const el = find(person.text, person.lang)[0];
    if (el) follow({ ...person, name: person.page ? `${person.name} (${person.page})` : person.name }, el);
  }
  show();
  list.setAttribute('aria-label', await t`Also on this page`);
  list.title = list.ariaLabel;
}

function follow({ client, name }, el) {
  const label = document.createElement('div');
  label.className = '-label';
  label.textContent = name;
  root.append(label);
  el.classList.add(EDITING);
  const placer = new Placer(label, { x: 'prepend', y: 'after', stayInWindow: false });
  placer.followElement(el);
  labels.set(client, { el, label, placer });
}

let timer;
function say(ms, ...content) {
  clearTimeout(timer);
  notice.replaceChildren(...content);
  show();
  if (ms) timer = setTimeout(() => { notice.replaceChildren(); show(); }, ms);
}

export const showConflict = async (name) => say(NOTICE_MS, name
  ? await t`${name} changed the same words. Yours stayed, the other version is in the history.`
  : await t`Someone changed the same words. Yours stayed, the other version is in the history.`);

export async function showStale() {
  const button = document.createElement('button');
  button.textContent = await t`Reload`;
  button.addEventListener('click', () => location.reload());
  say(0, await t`This page may have changed meanwhile.`, ' ', button);
}
