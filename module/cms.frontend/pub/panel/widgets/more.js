/* The panel's "more" sidebar: who is logged in, feedback, password, cms settings. */
import { hee, html } from '@qino/pub/html.js';
import { api } from '@qino/pub/api.js';
import { forget } from '@qino/pub/t.js';
import { ctx } from '@qino/pub/qino.js';

import { t } from '../../js/t.js';

export const css = `
.-moreWidget .-feedbackform textarea { width:100%; height:calc(var(--rem) * 12.5); margin-bottom:.5em; }
.-moreWidget .-feedbackform button { width:100%; }
.-moreWidget .-pwchange input { width:100%; }
.-moreWidget .-thanks { color:#4c4; display:block; margin:.5em 0; }
`;

const setting = (path) => api.core['ctx-settings'](path);
const reload = () => location.href = location.href.replace(/#.*$/, '');

export default async function (widget, { dialogs, signal }) {
  const [me, langs, draft, lang] = await Promise.all([
    api['cms.frontend'].feedback.get({}, { signal }),
    api.core.languages.get({}, { signal }),
    setting(['cms', 'feedback', 'text']).get({}, { signal }).catch(() => ''),
    setting(['core', 'lang_ns', 'cms']).get({}, { signal }).catch(() => ''),
  ]);
  const treeShowC = cms.panel.state.has('tree_show_c')?.get({ silent: true });
  const shortcuts = globalThis.qino?.cms?.shortcuts !== false;

  widget.head = t`More`;

  await widget.html`<div class=-moreWidget>
    <div class=-standalone>
      <header class="u2-flex -Between">
        <h3>${t`Logged in as:`} ${me.name}</h3>
        <div class=u2-flex style="--u2-Gap:calc(var(--rem) * .4)">
          <button class=-tour>${t`Start CMS tour`}</button>
          <form method=post style="display:inline">
            <input type=hidden name=csrfToken value="${ctx.csrfToken}">
            <button name=core_logout>${t`log out`}</button>
          </form>
        </div>
      </header>
    </div>
    <details open>
      <summary><span class=-title>${t`Feedback / Support`}</span></summary>
      <form class=-feedbackform>
        <textarea name=msg required placeholder="${t`Message to:`} ${me.email}" aria-label="${t`Feedback / Support`}">${draft}</textarea>
        <button>${t`send`}</button>
      </form>
    </details>
    <details>
      <summary><span class=-title>${t`Change password`}</span></summary>
      <form class="-pwchange u2-stack" style="--u2-Gap:calc(var(--rem) * .4); width:calc(var(--rem) * 13.4375)">
        <input type=password name=new autocomplete=new-password placeholder="${t`new password`}" aria-label="${t`new password`}">
        <input type=password name=new2 autocomplete=new-password placeholder="${t`repeat new password`}" aria-label="${t`repeat new password`}">
        <div><button>${t`change`}</button></div>
      </form>
    </details>
    <details>
      <summary><span class=-title>${t`CMS settings`}</span></summary>
      <div>
        <table class="u2-table -NoSideGaps">
          <tr>
            <td>${t`Language`}
            <td><select class=-changelang aria-label="${t`Language`}">
              <option value="" ${lang ? '' : 'selected'}>auto (${t`like website`})
              ${langs.all.map((l) => html`<option ${l === lang ? 'selected' : ''}>${l}`)}
            </select>
          <tr>
            <td>${t`Show content in structure?`}
            <td><input class=-treeShowC type=checkbox aria-label="${t`Show content in structure?`}" ${treeShowC ? 'checked' : ''}>
          <tr>
            <td>${t`Keyboard shortcuts`}
            <td><input class=-shortcuts type=checkbox aria-label="${t`Keyboard shortcuts`}" ${shortcuts ? 'checked' : ''}>
        </table>
      </div>
    </details>
    <details>
      <summary><span class=-title>${t`About`}</span></summary>
      <div>
        <a href="https://vanilla-cms.org/de/home" target=_blank>vanilla-cms.org</a><br>
        Feedback welcome!
      </div>
    </details>
  </div>`;

  widget.on('click', '.-tour', () => import('../intro.js').then(({ start }) => start()));

  widget.on('submit', '.-feedbackform', async (form, e) => {
    e.preventDefault();
    const msg = form.querySelector('[name=msg]');
    try {
      await api['cms.frontend'].feedback.post({ msg: msg.value, link: location.href });
    } catch (err) {
      return dialogs.alert(err.message);
    }
    msg.value = '';
    form.insertAdjacentHTML('beforebegin',
      `<i class=-thanks role=status>${hee(await t`Thank you for your feedback.`)} ${hee(await t`We will get back to you as soon as possible.`)}</i>`);
  });
  // the draft survives a closed panel; the send clears it server-side
  let draftTimer;
  widget.on('input', '[name=msg]', (inp) => {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => setting(['cms', 'feedback', 'text']).put({ value: inp.value }), 300);
  });

  widget.on('submit', '.-pwchange', async (form, e) => {
    e.preventDefault();
    const [pw, pw2] = ['new', 'new2'].map((n) => form.querySelector(`[name=${n}]`).value);
    if (pw !== pw2) return dialogs.alert(t`Passwords do not match`);
    try {
      await api.core.password.put({ pw });
      await dialogs.alert(t`Password changed successfully.`);
      form.reset();
    } catch (err) { await dialogs.alert(err.message); }
  });

  // the stored texts are in the old language: drop them before the page comes back
  widget.on('change', '.-changelang', (sel) => setting(['core', 'lang_ns', 'cms']).put({ value: sel.value }).then(forget).then(reload));
  widget.on('change', '.-treeShowC', (inp) => setting(['cms.frontend', 'ui', 'tree_show_c']).put({ value: inp.checked }).then(reload));
  widget.on('change', '.-shortcuts', (inp) => {
    globalThis.qino.cms.shortcuts = inp.checked;
    setting(['cms.frontend', 'shortcuts']).put({ value: inp.checked });
  });
}
