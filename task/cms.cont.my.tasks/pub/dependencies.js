import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";

const t = tAll.in("cms.cont.my.tasks");
/** How many tasks to pick from at once. */
const MAX = 8;
const LIST = "my-tasks-dependencies";
const make = (tag, props = {}, ...inside) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...inside);
  return el;
};

/** A task depended on, to open or to take off again. */
const chip = ({ id, title, done }, off, hidden) => {
  const open = make("button", { type: "button", className: "u2-unstyle", textContent: title || hidden, disabled: !title });
  open.dataset.open = id;
  const gone = make("button", { type: "button", className: "u2-unstyle", textContent: "×", title: off, ariaLabel: `${off}: ${title || hidden}` });
  gone.dataset.undepend = id;
  return make("span", { className: `-dependency${done ? " -done" : ""}` }, ...done ? ["✓ "] : [], open, " ", gone);
};

/** The field for the tasks one depends on: those so far, and one input to pick a task or to add a new one. */
export async function dependenciesField(needed) {
  const [legend, off, hidden, hint] = await Promise.all([t`Depends on`, t`No longer depends on it`, t`a task not shared with you`, t`Pick a task, or type a new one`]);
  const input = make("input", { type: "text", placeholder: hint, autocomplete: "off", role: "combobox", ariaExpanded: "false", ariaAutoComplete: "list", ariaLabel: legend });
  input.setAttribute("aria-controls", LIST);
  return make("fieldset", { className: "-dependencies", name: "dependencies" }, make("legend", { textContent: legend }),
    ...needed.map((one) => chip(one, off, hidden)),
    make("div", {}, input, make("ul", { id: LIST, role: "listbox", hidden: true })));
}

/** Make the field `set` of task `id` work; `queued` runs a change after the ones before it, `shown` is told once it is made. */
export function dependencies(set, id, { queued, shown }) {
  const input = set.querySelector("input"), list = set.querySelector("ul");
  const has = () => new Set(Array.from(set.querySelectorAll("[data-undepend]"), (b) => Number(b.dataset.undepend)));
  let own, found = [], asked = 0, marked = -1;

  const mark = (n) => {
    marked = n;
    for (const [i, el] of [...list.children].entries()) el.ariaSelected = String(i === n);
    const on = list.children[n];
    on ? input.setAttribute("aria-activedescendant", on.id) : input.removeAttribute("aria-activedescendant");
    on?.scrollIntoView({ block: "nearest" });
  };
  const close = () => {
    list.hidden = true;
    input.ariaExpanded = "false";
    mark(-1);
  };
  /** What fits what is typed, those beside the task first; last, to add it as a new one. */
  const offer = async () => {
    const text = input.value.trim(), turn = ++asked;
    own ??= api.task.task[id].get();
    const [task, add] = await Promise.all([own, t`Add as a new task`]);
    const not = has().add(task.id); // itself, and what it is part of
    for (const up of task.above) not.add(up.id);
    const max = MAX + not.size, lists = await Promise.all([
      api.task.tasks.get({ parent_id: task.parent_id, search: text, max }), api.task.tasks.get({ search: text, max }),
    ]);
    if (turn !== asked || document.activeElement !== input) return; // typed on since
    found = [...new Map(lists.flatMap((list) => list.tasks).map((one) => [one.id, one])).values()].filter((one) => !not.has(one.id)).slice(0, MAX);
    const options = found.map((task) => {
      const el = make("li", {}, make("span", { textContent: task.title }), make("small", { textContent: task.parent_title ?? "" }));
      el.dataset.id = task.id;
      return el;
    });
    if (text) options.push(make("li", { className: "-add" }, `+ «${text}» `, make("small", { textContent: add })));
    for (const [i, el] of options.entries()) Object.assign(el, { id: `${LIST}-${i}`, role: "option" });
    list.replaceChildren(...options);
    list.hidden = !options.length;
    input.ariaExpanded = String(!list.hidden);
    mark(text ? 0 : -1);
    list.scrollIntoView({ block: "nearest" });
  };
  const pick = (option) => {
    const title = input.value.trim(), known = found.find((one) => one.id === Number(option.dataset.id));
    input.value = "";
    close();
    queued(async () => {
      const other = known?.id ?? (await api.task.tasks.post({ title, parent_id: Number(id) })).id;
      await api.task.task[id].dependencies[other].put().catch(async (e) => {
        throw e.status === 409 ? new Error(await t`That task depends on this one itself.`) : e;
      });
      input.parentElement.before(chip(known ?? { id: other, title }, await t`No longer depends on it`), " ");
      shown([set]);
    });
  };

  input.addEventListener("focus", offer);
  input.addEventListener("input", offer);
  input.addEventListener("blur", close);
  input.addEventListener("change", (e) => e.stopPropagation()); // no field of the task
  input.addEventListener("keydown", (e) => {
    const n = list.children.length, open = !list.hidden;
    if (e.key === "Enter") {
      e.preventDefault(); // never the form
      if (open && marked >= 0) pick(list.children[marked]);
    } else if (e.key === "Escape" && open) {
      e.preventDefault(); // the list, not the dialog
      e.stopPropagation();
      close();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return offer();
      mark(e.key === "ArrowDown" ? (marked + 1) % n : (marked <= 0 ? n : marked) - 1);
    }
  });
  list.addEventListener("pointerdown", (e) => e.preventDefault()); // the input keeps the focus
  list.addEventListener("click", (e) => {
    const option = e.target.closest("li");
    if (option) pick(option);
  });
  set.addEventListener("click", (e) => {
    const gone = e.target.closest("[data-undepend]");
    if (gone) queued(async () => {
      await api.task.task[id].dependencies[gone.dataset.undepend].delete();
      gone.parentElement.remove();
      shown([set]);
    });
  });
}
