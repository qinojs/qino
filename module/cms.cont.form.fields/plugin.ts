import { contactKey, hee, html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import { sortedNames } from "./mod.ts";
import api from "./nodeApi.ts";

import type { Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";
import type { Form } from "@qino/qino/cms.cont.form";

const settingsSchema = {
  properties: {
    field_order: { type: "string", description: "Comma-separated field names defining their order." },
    fields: {
      description: "The fields, keyed by the name their label was turned into.",
      additionalProperties: {
        properties: {
          type: { type: "string", description: "Input type: text, textarea, email, number, date, checkbox, select, radio, file." },
          required: { type: "boolean", description: "The form cannot be sent while this field is empty." },
          default: { type: "string", description: "Prefilled value." },
          autocomplete: { type: "string", description: "HTML autocomplete token." },
          disable_if: { type: "string", description: "Disable this field while a condition on another one holds, in u2-disableif syntax: \"age>33\", \"kind=other\", \"newsletter\", \"!newsletter\"." },
          copy_to_sender: { type: "boolean", description: "For email: also send a copy of the entry to the address entered here." },
        },
      },
    },
  },
};

/** A node text exactly as the textarea wrote it — no markup to strip, nothing trimmed. */
const rawText = async (node: Node, name: string) => (await (await node.text(name)).string()) ?? "";
const plain = async (node: Node, name: string) => (await node.showText(name)).plain();

/**
 * Options of a select or radio, one per line. Empty lines stay (a select's empty option), so no
 * `plain()`, which would trim them away.
 */
async function choicesOf(node: Node, name: string) {
  const lines = (await rawText(node, name + "_options")).replaceAll("\r", "").split("\n").map((c) => c.trim());
  while (lines.at(-1) === "") lines.pop(); // the newline behind the last line is none
  return lines;
}

function attrs(list: Record<string, string | number | boolean | undefined>) {
  let str = "";
  for (const [n, v] of Object.entries(list)) {
    if (v === false || v === undefined || v === "") continue;
    str += v === true ? ` ${n}` : ` ${n}="${hee(v)}"`;
  }
  return html.raw(str);
}

/** Same address rule as user contacts. A typo must fail the field, not the mail (an invalid
 *  reply-to would block the owner's notification). */
const isEmail = (value: string) => { try { return !!contactKey("email", value); } catch { return false; } };

/** One field: its markup plus everything it contributes to the form. */
async function field(node: Node, name: string, form: Form | undefined, ctx: Ctx, taken: boolean) {
  const set = node.settings.fields[name];
  const type = String(set.type() ?? "") || "text";
  const label = await plain(node, name + "_title") || name;
  const required = !!set.required();
  // read for every type on purpose: it creates the _options/_placeholder texts the widget edits by id
  const choices = await choicesOf(node, name);

  const posted = form?.value(name);
  const value = posted ?? String(set.default() ?? "");

  let error = "";
  if (form?.sent) {
    const t = node.app.t.in("cms.cont.form");
    if (type === "file") {
      // ReqBody keeps only the last file per field name
      const file = await ctx.req.files[name]?.catch(() => undefined);
      if (file?.name) form.files.push({ field: name, upload: file });
      else if (required) error = await t`This field is required`;
    } else if (required && !value) {
      error = await t`This field is required`;
    } else if (type === "email" && value && !isEmail(value)) {
      error = await t`Please enter a valid e-mail address`;
    } else if (value) {
      form.values[name] = type === "number" ? Number(value) : type === "checkbox" ? true : value;
      form.labels[name] = label;
      if (type === "email") {
        form.replyTo ||= value;
        if (set.copy_to_sender()) form.recipients.push(value);
      }
    }
    if (error) form.errors++;
  }

  const placeholder = await plain(node, name + "_placeholder");

  // The condition refers to other fields by name; render() loads its script.
  const disableIf = String(set.disable_if() ?? "").trim();

  const common = {
    id: `${node.id}_${name}`,
    name,
    autocomplete: String(set.autocomplete() ?? ""),
    placeholder,
    required,
    "u2-disableif": disableIf,
    "aria-invalid": error && "true",
    "aria-describedby": error && `${node.id}_${name}_error`,
  };

  let control: HtmlString;
  switch (type) {
    case "textarea":
      control = html`<textarea${attrs(common)}>${value}</textarea>`;
      break;
    case "checkbox":
      // an unchecked box sends nothing: Form.value() reports a sent form's missing field as ""
      control = html`<input type=checkbox value=1${attrs({ ...common, checked: !!value })}>`;
      break;
    case "radio": {
      const boxes = choices.filter(Boolean).map((choice, i) =>
        html`<label><input type=radio${attrs({ ...common, id: undefined, required: required && i === 0, value: choice, checked: value === choice })}> ${choice}</label>`
      );
      control = html`<span class="u2-flex -radioBoxes">${boxes}</span>`;
      break;
    }
    case "select": {
      const opts = choices.map((choice) => html`<option${attrs({ value: choice, selected: value === choice })}>${choice}</option>`);
      control = html`<select${attrs(common)}>${opts}</select>`;
      break;
    }
    case "file":
      control = html`<input type=file${attrs({ ...common, accept: choices.filter(Boolean).join(",") })}>`;
      break;
    default:
      control = html`<input${attrs({ ...common, type, value })}>`;
  }

  return html.async`<tr class="-item -item-${name}">
      <th scope=row><label for="${common.id}">${node.cms.text(node, name + "_title", { tag: "span" })}${required ? " *" : ""}</label>${taken
        ? html.async` <span class=-taken title="${node.app.t.in("cms.cont.form")`Another field block of this form has a field "${name}" too: only one value is kept.`}">!</span>`
        : ""}
      <td>${control}${error && html`<div class=-error id="${common.id}_error">${error}</div>`}`;
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  /* One walk up the tree: the open form comes from form's render state (read, not imported —
     form depends on this module); whether we are in a form at all comes from the tree, which also
     works when the node renders alone (panel reload). */
  u2.assets(ctx, [
    "attr/disableif/disableif.js", "class/table/table.css", "class/flex/flex.css",
    "el/alert/alert.js", "el/alert/alert.css",
  ]);
  const path = [...(await node.path()).values()].reverse();
  const open: Map<number, Form> | undefined = ctx.state["cms.cont.form"];
  const form = open?.size ? path.map((n) => open.get(n.id)).find(Boolean) : undefined;

  const edit = await node.edit();
  const fields = [];
  for (const name of sortedNames(node)) {
    // names are one per form: another block's field of the same name would take its value
    const taken = !!form && (form.owners.get(name) ?? node.id) !== node.id;
    if (!taken) form?.owners.set(name, node.id);
    fields.push(await field(node, name, form, ctx, edit && taken));
  }

  const warning = edit && !path.some((n) => n.vs.module === "cms.cont.form")
    ? html.async`<tr><td colspan=2><u2-alert open variant=warning>${node.app.t.in("cms.cont.form")`This module belongs inside a "cms.cont.form" module.`}</u2-alert>`
    : "";

  const table = html.async`<table class="u2-table -Fields -Flex -NoSideGaps">${warning}${fields}</table>`;
  const title = (await node.showTitle()).plain();
  return title ? html.async`<fieldset>${node.cms.text(node, "title", { tag: "legend" })}${table}</fieldset>` : table;
}

export const cms = {
  node: {
    render,
    widget: "pub/widget.js",
    settingsSchema,
    api,
    css: ["pub/main.css"],
  },
};
