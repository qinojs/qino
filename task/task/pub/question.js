import { t as tAll } from "@qino/pub/t.js";

const t = tAll.in("task");
const make = (tag, props, ...inside) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...inside);
  return el;
};

/** The field to answer a task that asks something: a click on a choice is the answer, or a text of one's own; `send` gets it, and may refuse. */
export async function question({ ask, answer }, send) {
  const [legend, own, best] = await Promise.all([t`Your answer`, t`Answer`, t`recommended`]);
  const choices = ask.enum ?? ask.examples ?? [];
  const field = make("fieldset", { className: "task-question" }, make("legend", { textContent: legend }));
  const give = async (value) => {
    if (!value) return;
    field.disabled = true; // once
    try {
      await send(value);
    } catch (e) {
      field.disabled = false;
      const { alert } = await import("@qino/u2/js/dialog/dialog.js");
      await alert(e?.message || String(e));
    }
  };
  for (const [i, choice] of choices.entries()) {
    const button = make("button", { type: "button", className: "-choice", onclick: () => give(choice) }, choice);
    if (!i && choices.length > 1) button.append(" ", make("small", { textContent: best }));
    field.append(button, " ");
  }
  if (ask.enum) return field;
  const text = make("textarea", { name: "answer", rows: 1, defaultValue: answer, ariaLabel: legend });
  field.append(make("div", { className: "-own" }, text, " ", make("button", { type: "button", textContent: own, onclick: () => give(text.value.trim()) })));
  return field;
}
