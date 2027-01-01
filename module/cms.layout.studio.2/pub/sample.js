import { html } from "@qino/pub/html.js";
import { t as tAll } from "@qino/pub/t.js";

const t = tAll.in("cms.layout.studio.2");

/** Everything a page may be made of, once. For the eye, for the AI and for the check. `data-for`: the group of the form it belongs to. */
export const sample = async (title) => String(await html.async`<section data-for=type><div class=u2-width>
    <h1>${title}</h1>
    <p>${t`A paragraph shows how your texts will read: calm or lively, tight or airy.`} <a href="#content">${t`A link`}</a>, <strong>${t`something strong`}</strong>, <mark>${t`something marked`}</mark>.</p>
    <h2>${t`Heading of a section`}</h2>
    <p>${t`Below it comes what it promises.`}</p>
    <h3>${t`A smaller heading`}</h3>
    <ul><li>${t`First point`}</li><li>${t`Second point`}</li></ul>
    <ol><li>${t`First step`}</li><li>${t`Second step`}</li></ol>
    <h4>${t`An even smaller one`}</h4>
    <blockquote><p>${t`A quote may stand out a little.`}</p></blockquote>
    <hr>
    <p><small>${t`Small print`}</small> <code>code</code></p>
  </div></section>
  <section data-for=controls><div class=u2-width>
    <h2>${t`Buttons and fields`}</h2>
    <p><a class=btn href="#content">${t`Button`}</a> <button type=button>${t`Send`}</button> <button type=button disabled>${t`Disabled`}</button></p>
    <form class=u2-grid style="--u2-Items-width:16rem">
      <label>${t`Name`}<br><input name=sample-name placeholder="${t`First and last name`}"></label>
      <label>${t`Date`}<br><input type=date name=sample-date></label>
      <label>${t`Choice`}<br><select name=sample-choice><option>${t`First point`}<option>${t`Second point`}</select></label>
      <label>${t`Message`}<br><textarea name=sample-message rows=3></textarea></label>
      <fieldset><legend>${t`Options`}</legend>
        <label><input type=checkbox checked> ${t`First point`}</label><br>
        <label><input type=radio name=sample-radio checked> ${t`Second point`}</label></fieldset>
      <label>${t`Amount`}<br><input type=range></label>
    </form>
  </div></section>
  <section data-for=surfaces><div class=u2-width>
    <h2>${t`Cards and tables`}</h2>
    <div class=u2-grid style="--u2-Items-width:15rem">${[t`First point`, t`Second point`, t`Third point`].map((name) => html.async`<div class=u2-card>
      <div><h3>${name}</h3><p>${t`Below it comes what it promises.`}</p></div></div>`)}</div>
    <br>
    <table><thead><tr><th>${t`Day`}<th>${t`Time`}<th>${t`Price`}</thead><tbody>
      <tr><td>${t`Monday`}<td>9.00<td>12.00<tr><td>${t`Tuesday`}<td>10.30<td>24.00<tr><td>${t`Wednesday`}<td>14.00<td>8.50</tbody></table>
    <br>
    <details open><summary>${t`To open`}</summary><p>${t`Below it comes what it promises.`}</p></details>
    <details><summary>${t`Another one`}</summary><p>${t`Below it comes what it promises.`}</p></details>
  </div></section>`);
