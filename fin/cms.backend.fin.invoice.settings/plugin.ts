import { ApiError, html } from "@qino/qino";
import { backend } from "@qino/qino/cms.backend";
import { inFin } from "@qino/qino/cms.backend.fin";

import manifest from "./manifest.json" with { type: "json" };

import type { App, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const { name } = manifest;

export async function install({ app }: { app: App }): Promise<void> {
  await backend.install(app, name, { en: "Settings", de: "Einstellungen" });
}

export const uninstall = ({ app }: { app: App }): Promise<void> => backend.uninstall(app, name);

/** A setting as the page shows it: `text` is stored as typed, `number` empty is none (the default),
 *  `list` numbers separated by commas, `check` a yes or no, `css` a style sheet. `required` where empty would break it. */
type Field = { key: string; type: "text" | "number" | "list" | "check" | "css"; label: unknown; help: unknown; required?: boolean };

/** What each module's settings are, in the order they are shown; its keys are all the page writes. */
function fields(t: App["t"]): Record<string, Field[]> {
  return {
    "fin.invoice": [
      { key: "number", type: "text", required: true, label: t`Invoice number`,
        help: t`How numbers are made: {year} is the year, {n} counts on. E.g. R{year}-{n}` },
      { key: "creditNumber", type: "text", label: t`Credit note number`,
        help: t`The same for credit notes. Empty: they count on with the invoices` },
      { key: "proformaNumber", type: "text", required: true, label: t`Pro forma number`, help: t`The same for pro forma invoices` },
      { key: "reminderNumber", type: "text", required: true, label: t`Reminder number`, help: t`The same for reminders` },
      { key: "term", type: "number", required: true, label: t`Days to pay`,
        help: t`Due so many days after the invoice date, unless the invoice says otherwise` },
      { key: "taxRate", type: "number", label: t`VAT rate in %`, help: t`For lines that name none. Empty: no VAT` },
      { key: "method", type: "text", label: t`Payment method`,
        help: t`What an issued invoice asks for, e.g. qrbill: its payment slip then goes with it` },
      { key: "css", type: "css", label: t`CSS of the document`,
        help: t`Changes how the invoice looks, e.g. where the address stands` },
    ],
    "fin.invoice.reminder": [
      { key: "days", type: "list", label: t`Remind by itself after`,
        help: t`Days after the due date, one per level: the payment reminder, then the reminders. E.g. 10, 20, 30. Empty: only by hand` },
      { key: "fees", type: "list", label: t`Fees per level`,
        help: t`With VAT, in the invoice's currency, e.g. 0, 20, 30. Only where agreed (terms). Empty: none` },
      { key: "interest", type: "number", label: t`Default interest in % a year`,
        help: t`From the first reminder on, on what is open; 5 % by law in Switzerland. Empty: none` },
      { key: "term", type: "number", required: true, label: t`Days to pay a reminder`, help: t`Due so many days after it` },
      { key: "issue", type: "check", label: t`Issue at once`,
        help: t`Otherwise a reminder waits as a draft, to be looked at and issued by hand` },
      { key: "send", type: "check", label: t`Send by email`, help: t`An issued reminder goes to the customer by email, with its PDF` },
    ],
  };
}

/** A module's settings as a form, each with what it means. */
function form(app: App, module: string, head: unknown, list: Field[]): Promise<HtmlString> {
  const values = app.settings[module];
  const input = async (f: Field) => {
    const value = await values[f.key];
    if (f.type === "check") return html`<input type=checkbox name=${f.key} value=1${value ? " checked" : ""}>`;
    if (f.type === "css") {
      return html`<u2-code trim editable language=css><textarea name=${f.key} rows=12>${value}</textarea></u2-code>`;
    }
    const attrs = f.type === "number" ? html` type=number step=any min=0`
      : f.type === "list" ? html` pattern="[0-9., ]*"` : "";
    return html`<input name=${f.key} value="${value}"${attrs}${f.required ? " required" : ""}>`;
  };
  return html.async`<form class=u2-card data-settings=${module}>
    <div class=-head>${head}</div>
    <table class=u2-table>${list.map((f) => html.async`<tr><th>${f.label}
      <td>${input(f)}<br><small>${f.help}</small>`)}</table>
    <div><button>${app.t`Save`}</button></div>
  </form>`;
}

/** The settings of `fin.invoice`, the CSS its document is printed with among them, and, where installed, of its reminders. */
function render(node: Node): Promise<HtmlString> {
  const { app } = node;
  const t = app.t;
  const all = fields(t);
  return html.async`<div class=u2-flex>
  ${form(app, "fin.invoice", t`Settings`, all["fin.invoice"])}
  ${app.modules.linked("fin.invoice.reminder") ? form(app, "fin.invoice.reminder", t`Reminders`, all["fin.invoice.reminder"]) : ""}
</div>`;
}

/** Node access is the permission — whoever may open this page may change what it shows. */
async function api(node: Node, vars: Record<string, unknown>): Promise<unknown> {
  const { app } = node;
  const { module, ...values } = (vars.settings ?? {}) as Record<string, string>;
  const list = fields(app.t)[module];
  if (!list || module === "fin.invoice.reminder" && !app.modules.linked(module)) return null;
  const checked = new Map<string, unknown>();
  for (const f of list) {
    const raw = String(values[f.key] ?? "").trim();
    if (f.required && !raw && f.type !== "check") throw new ApiError(422, `${await f.label}: ${await app.t`required`}`);
    if (f.type === "list" && !/^[0-9., ]*$/.test(raw)) throw new ApiError(422, `${await f.label}: ${await app.t`numbers separated by commas`}`);
    if (f.type === "number" && raw && !(Number(raw) >= 0)) throw new ApiError(422, `${await f.label}: ${await app.t`a number`}`);
    checked.set(f.key, f.type === "check" ? !!raw : f.type === "number" ? (raw ? Number(raw) : undefined) : raw);
  }
  for (const [key, value] of checked) await app.settings[module][key](value);
  return { ok: true };
}

export const cms = {
  node: {
    access: 1,
    js: ["pub/main.js"],
    render: inFin(render),
    api: inFin(api),
  },
};
