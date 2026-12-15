import { html } from "@qino/qino";

import type { App, HtmlString } from "@qino/qino";

export type Size = [name: string, bytes: number];

const TOP = 5;

const row = ([name, bytes]: Size) =>
  html`<tr>
    <td>${name}
    <td style="text-align:right"><u2-bytes>${bytes}</u2-bytes>`;

/** `totals` as given, then the biggest of `sizes`; the rest is folded. */
export function sizeTable(app: App, label: unknown, totals: HtmlString, sizes: Size[]): Promise<HtmlString> {
  const sorted = sizes.toSorted((a, b) => b[1] - a[1]);
  const rest = sorted.slice(TOP);
  return html.async`
<table class=u2-table>
  <tbody>${totals}
  <tbody>
    <tr><th colspan=2>${label}
    ${sorted.slice(0, TOP).map(row)}
</table>
${rest.length ? html.async`<details>
  <summary>${app.t`${rest.length} more`}</summary>
  <div style="max-height:30rem; overflow:auto"><table class=u2-table><tbody>${rest.map(row)}</table></div>
</details>` : ""}`;
}
