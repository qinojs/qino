/* Panel widget: what happens to a sent form — where it is kept, where it goes, what it writes. */
import { html, unhee } from '@qino/pub/html.js';
import { api } from '@qino/pub/api.js';
import { t as tAll } from '@qino/pub/t.js';

const t = tAll.in('cms.cont.form');

import { bindSettings } from '@qino/m/cms/pub/js/cms.js';

export const css = `
qcms-widget > .-form {
  td { padding:.3em .6em .3em 0; vertical-align:top; }
  .-input { min-height:1.9em; padding:.4em; border:1px solid var(--color-text); outline:none; }
  .-input:focus { border-color:var(--cms-color); }
  label { display:block; }
}
`;

export default async function (widget, { node, signal }) {
  const ref = api.cms.node(node.id);
  // the page's language: the texts are read and written in it, and the labels say which it is
  const lang = document.documentElement.lang;
  const [settings, texts, contents] = await Promise.all([
    ref.settings.get({}, { signal }),
    // naming them creates the ones this node has not written yet, so each has an id to bind to
    ref.texts.get({ values: true, lang, names: 'mailSubject,email_before,email_after' }, { signal }),
    ref.contents.get({}, { signal }),
  ]);
  // the success content is created with the node; without it the row stays empty
  const success = contents.find((c) => c.name === 'success');
  const successHtml = success ? await api.cms.node(success.id).html.get({}, { signal }) : '';

  const { mailSubject: subject, email_before: before, email_after: after } = texts;

  await widget.html`<table class="-form u2-table -Fields -Flex -NoSideGaps">
    <tr>
      <td>${t`On success go to page`}
      <td><input type=number min=1 setting=success_page value="${settings.success_page}">
    <tr>
      <td>${t`…or show this content`}
      <td>${html.raw(successHtml)}
    <tr>
      <td>${t`Recipients`}<br><small>${t`(empty: the site's own address)`}</small>
      <td><textarea rows=2 setting=recipients>${settings.recipients}</textarea>
    <tr>
      <td>${t`Subject`} (${lang})<br><small>${t`(the page title is used when empty)`}</small>
      <td><input cmstxt="${subject.id}" cmslang=${lang} value="${unhee(subject.value)}">
    <tr>
      <td>${t`E-Mail above`} (${lang})
      <td><div class=-input contenteditable cmstxt="${before.id}" cmslang=${lang}>${html.raw(before.value)}</div>
    <tr>
      <td>${t`E-Mail below`} (${lang})
      <td><div class=-input contenteditable cmstxt="${after.id}" cmslang=${lang}>${html.raw(after.value)}</div>
    <tr>
      <td>${t`Buttons`}
      <td>
        <label><input type=checkbox setting=button_submit ${settings.button_submit ?? true ? 'checked' : ''}> ${t`Submit`}</label>
        <label><input type=checkbox setting=button_reset ${settings.button_reset ? 'checked' : ''}> ${t`Reset`}</label>
  </table>`;

  bindSettings(widget, ref);
}
