import { html } from "@qino/qino";

import type { HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

/** The period to take along, last year by default, and what comes with it. */
export function render(node: Node): Promise<HtmlString> {
  const t = node.app.t;
  const year = new Date().getFullYear() - 1;
  return html.async`<div class=u2-flex>
  <div class=u2-card>
    <div class=-head>${t`Export for the fiduciary`}</div>
    <form data-export>
      <input type=date name=from value="${year}-01-01" required> –
      <input type=date name=to value="${year}-12-31" required>
      <button>${t`Download`}</button>
    </form>
    <p><small>${t`A ZIP: the journal and the balances as CSV, and the receipts of the entries. An invoice printed after it was booked is not among them.`}</small>
  </div>
</div>`;
}
