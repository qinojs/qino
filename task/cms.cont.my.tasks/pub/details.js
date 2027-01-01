import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";
import * as dialog from "@qino/u2/js/dialog/dialog.js";
import { question } from "../../task/pub/question.js";
import { dependencies, dependenciesField } from "./dependencies.js";
import { dueOf, HASH } from "./main.js";

const t = tAll.in("cms.cont.my.tasks");
// u2 elements only export their class: defined here, else the page's u2 (its layout's version) would take it
const editor = () => Promise.all([import("@qino/u2/el/rte/rte.js").then(({ default: U2Rte }) => {
  customElements.get("u2-rte") || customElements.define("u2-rte", U2Rte);
}), import("@qino/u2/js/rte/link.js").catch(() => {})]); // the inline editing of the cms may have brought its own

/** How many of the tasks below show, open and done ones each: as many as a list gives. */
const MAX = 200;
/** What the details form holds of a task, by the task's own names; the due is put together of date and time. */
const FIELDS = ["description", "answer", "start", "repeat", "priority", "estimate", "usr_id", "parent_id"];
/** The estimates to pick from, in minutes. */
const ESTIMATES = [15, 30, 60, 120, 240, 480, 960];
/** What the form says the task asks, as JSON; `{"enum":[]}` for no question. Other keywords of `was` stay, and whether only its choices are allowed. */
const askOf = (data, was) => {
  if (!data.has("asks")) return `{"enum":[]}`;
  const { examples, enum: only, ...ask } = was ?? {}, choices = data.get("choices").split("\n").map((line) => line.trim()).filter(Boolean);
  return JSON.stringify(choices.length ? { ...ask, [only ? "enum" : "examples"]: choices } : ask);
};
/** Name the task in the address, or none, keeping whatever else the hash holds; no new history entry. */
const link = (id) => {
  const hash = new URLSearchParams(location.hash.slice(1));
  id ? hash.set(HASH, id) : hash.delete(HASH);
  history.replaceState(history.state, "", `${location.pathname}${location.search}${hash.size ? `#${hash}` : ""}`);
};

/**
 * All of task `id` in one form over the block `el`, the field named `focus` focused: each change saved at once, or
 * the task deleted. Who came by a link gets what matters to them, and a button to mark it done. `live` shows the list anew, `edit` opens another task, `remove` deletes one. Resolves false if nothing is left to show.
 */
export async function details(el, id, { focus, live, edit, remove }) {
  // from the server, not the list: a task done, or not in it, opens as well; one that can't, unlinked
  const task = await api.task.task[id].get().catch((e) => (link(null), Promise.reject(e)));
  link(id);
  const item = el.querySelector(`.-tree [data-id="${id}"]`), top = el.dataset.root ?? "0", parent = String(task.parent_id);
  const { guest } = el.dataset;
  const [people, grants, openBelow, doneBelow, above, links] = await Promise.all([api.task.task[id].people.get(), api.task.task[id].access.get(),
    api.task.tasks.get({ parent_id: Number(id), max: MAX }), api.task.tasks.get({ parent_id: Number(id), done: true, max: MAX }),
    parent !== top && parent !== "0" ? api.task.task[parent].get().catch(() => null) : null,
    api.headers.authorization ? null : api.task.task[id].links.get(), editor()]); // who came by a link makes none
  const needed = guest ? null : task.dependencies;
  const had = new Set(grants.map((g) => String(g.grp_id)));
  const form = document.createElement("div");
  form.className = "-details";

  const field = (label, control) => {
    const wrap = document.createElement("label");
    wrap.append(label, control);
    form.append(wrap);
  };
  const input = (name, value, type = "text") => Object.assign(document.createElement("input"), { name, type, defaultValue: value });
  const select = (name, options, now) => {
    const box = document.createElement("select");
    box.name = name;
    for (const [value, text] of options) box.append(option(text, value, value === now));
    return box;
  };
  /** A group of choices under its legend. */
  const group = (legend, attrs) => {
    const set = form.appendChild(Object.assign(document.createElement("fieldset"), attrs));
    set.append(Object.assign(document.createElement("legend"), { textContent: legend }));
    return set;
  };

  // the task above, to go up to
  if (above) form.append(opener(parent, `↑ ${above.title}`, "-up"));
  const title = input("title", task.title);
  const [
    lTitle, lDesc, lDue, lTime, lOnce, lDaily, lWeekly, lMonthly, lYearly, lRepeat,
    lNone, lLow, lMed, lHigh, lPrio, lEst, lResp, lNoOne, lTop, lBelow, lShared, lTasksBelow, lDone, lClose, lDel, lFrom,
  ] = await Promise.all([
    t`Title`, t`Description`, t`Due`, t`Time`, t`Once`, t`Daily`, t`Weekly`, t`Monthly`, t`Yearly`, t`Repeat`,
    t`None`, t`Low`, t`Medium`, t`High`, t`Priority`, t`Estimate`, t`Responsible`, t`No one`, t`At the top`, t`Below`,
    t`Shared with`, t`Tasks below`, t`Done`, t`Close`, t`Delete`, t`From`,
  ]);
  title.required = true;
  field(lTitle, title);
  const rte = document.createElement("u2-rte"), text = rte.appendChild(document.createElement("textarea"));
  text.name = "description";
  text.textContent = task.description;
  field(guest && !task.ask ? await t`Description and answer` : lDesc, rte);
  // what makes it a question: the answers to choose from, shown once it is one
  if (!guest) {
    const set = form.appendChild(make("fieldset", { name: "ask" })), more = make("div", { hidden: !task.ask });
    const check = (name, on, text) => make("label", {}, make("input", { type: "checkbox", name, defaultChecked: on }), " ", text);
    const choices = make("textarea", { name: "choices", rows: 3, textContent: (task.ask?.enum ?? task.ask?.examples ?? []).join("\n") });
    more.append(make("label", {}, await t`Suggested answers, one per line, the recommended first`, choices));
    set.append(check("asks", !!task.ask, await t`Is a question`), more);
  }
  form.append(make("div", { className: "-reply", hidden: true }));
  if (!guest) field(lFrom, input("start", task.start, "date"));
  // a date, and a time if it is to be at one: in the zone it has, else the browser's
  const [date, time, zone] = dueParts(task.due);
  field(lDue, input("due", date, "date"));
  if (!guest || time) field(lTime, input("time", time, "time"));
  if (!guest) {
    const rules = [["", lOnce], ["FREQ=DAILY", lDaily], ["FREQ=WEEKLY", lWeekly],
      ["FREQ=MONTHLY", lMonthly], ["FREQ=YEARLY", lYearly]];
    if (!rules.some(([rule]) => rule === task.repeat)) rules.push([task.repeat, task.repeat]);
    field(lRepeat, select("repeat", rules, task.repeat));
    // three levels, one click each, marked as in the list; one set finer elsewhere stays as it is
    const levels = [["0", "–", lNone], ["33", "!", lLow], ["67", "!!", lMed], ["100", "!!!", lHigh]];
    const priority = String(task.priority), choices = group(lPrio);
    if (!levels.some(([value]) => value === priority)) levels.push([priority, priority, priority]);
    for (const [value, mark, name] of levels) {
      const radio = Object.assign(document.createElement("input"), { type: "radio", name: "priority", value, defaultChecked: value === priority });
      radio.setAttribute("aria-label", name);
      choices.appendChild(Object.assign(document.createElement("label"), { title: name })).append(radio, " ", mark);
    }
    // a few durations to pick; one set otherwise stays as it is
    const lasts = new Intl.DurationFormat(document.documentElement.lang || undefined, { style: "short" });
    const spans = [0, ...ESTIMATES, ...task.estimate && !ESTIMATES.includes(task.estimate) ? [task.estimate] : []];
    field(lEst, select("estimate", spans.map((min) =>
      [String(min), min ? lasts.format({ hours: Math.floor(min / 60), minutes: min % 60 }) : lNone]), String(task.estimate)));
    field(lResp, select("usr_id", [["0", lNoOne], ...people.map((p) => [String(p.id), p.name])], String(task.usr_id)));
    const places = [[top, lTop]];
    for (const other of el.querySelectorAll(".-tree [data-id]")) {
      if (other.dataset.id === id || item?.contains(other)) continue; // not below itself
      places.push([other.dataset.id, " ".repeat(ancestors(other) + 1) + other.querySelector(".-title").value]);
    }
    // where it is, even when that is not in the list: a select without it would move it
    if (!places.some(([value]) => value === parent)) places.push([parent, above?.title ?? parent]);
    field(lBelow, select("parent_id", places, parent));
    form.append(await dependenciesField(needed));
  }
  // the tasks right below, open and done: ticked off here too, or opened
  if (openBelow.total || doneBelow.total) {
    const below = group(lTasksBelow, { className: "-below" });
    for (const sub of [...openBelow.tasks, ...doneBelow.tasks]) {
      const box = Object.assign(document.createElement("input"), { type: "checkbox", value: sub.id, defaultChecked: !!sub.done });
      box.setAttribute("aria-label", lDone);
      below.appendChild(Object.assign(document.createElement("div"), { className: sub.done ? "-done" : "" })).append(box, " ", opener(sub.id, sub.title));
    }
  }
  const groups = el.querySelector("template.-groups").content.cloneNode(true);
  for (const box of groups.querySelectorAll("input")) box.defaultChecked = had.has(box.name);
  if (groups.firstElementChild) group(lShared, { name: "shared" }).append(groups);
  // links for people without a login; one's url shows once, as it is made
  if (links) {
    const set = group(await t`Links`, { className: "-links" });
    for (const link of links) set.append(linkRow(link, await t`Take back`));
    const add = Object.assign(document.createElement("button"), { type: "button", className: "-link", textContent: await t`Create a link` });
    set.append(add);
  }

  // each change is saved as it is made, one after the other, and the list behind shows it at once
  let saved, queue = Promise.resolve(), sheet, goTo, answered;
  const values = (f) => {
    const data = new FormData(f), due = data.get("due"), at = data.get("time");
    return { title: data.get("title").trim(), ...Object.fromEntries(FIELDS.map((key) => [key, data.get(key)])),
      due: due && at ? `${due}T${at}` : due, ask: guest ? "" : askOf(data, task.ask) };
  };
  const queued = (fn) => queue = queue.then(fn).catch(async (e) => {
    console.warn("task", e);
    await dialog.alert(e?.message || String(e));
  });
  const shown = (fields) => {
    if (!fields.length) return;
    live();
    fields.forEach(flash);
  };
  const save = (f) => queued(async () => {
    if (!f.checkValidity()) return; // a task keeps a title
    const fields = [], next = values(f);
    // sharing first: who may be responsible can depend on it
    for (const box of f.querySelectorAll("fieldset[name=shared] input")) {
      if (box.checked === had.has(box.name)) continue;
      await api.task.task[id].access[box.name].put({ access: box.checked ? 2 : 0 });
      box.checked ? had.add(box.name) : had.delete(box.name);
      fields.push(box);
    }
    const keys = Object.keys(next).filter((key) => next[key] !== saved[key]);
    if (keys.length) {
      await api.task.task[id].patch(Object.fromEntries(keys.map((key) =>
        [key, key === "due" ? dueOf(next.due, zone) : key === "ask" ? JSON.parse(next.ask) : typeof task[key] === "number" ? Number(next[key]) : next[key]])));
    }
    saved = next;
    if (keys.includes("ask")) { // to answer as it is asked now
      f.querySelector(".-reply").replaceWith(await reply(JSON.parse(next.ask), next.answer ?? ""));
      saved.answer = new FormData(f).get("answer");
    }
    shown([...fields, ...keys.map((key) => f.querySelector(`[name="${key}"]`))]);
  });
  /** A task below ticked off or opened again. */
  const tick = (box) => queued(async () => {
    await api.task.task[box.value].patch({ done: box.checked });
    box.parentElement.classList.toggle("-done", box.checked);
    shown([box]);
  });
  /** Make a link, for someone by name, and show it to copy. */
  const share = async (button) => {
    const name = (await dialog.prompt(await t`Who is the link for? Anyone who has it can edit this task and the ones below it.`))?.trim();
    if (!name) return;
    const { id: made, url } = await api.task.task[id].links.post({ name });
    const row = linkRow({ id: made, name }, await t`Take back`);
    const box = Object.assign(document.createElement("input"), { readOnly: true, value: url });
    box.setAttribute("aria-label", name);
    row.append(box, Object.assign(document.createElement("small"), { textContent: await t`Copy it now: it is not shown again.` }));
    button.before(row);
    box.select();
  };
  // answered, the task is done
  const reply = async (ask, answer) => {
    if (!ask || ask.enum?.length === 0) return make("div", { className: "-reply", hidden: true });
    const field = await question({ ask, answer }, async (answer) => {
      await queue;
      await api.task.task[id].patch({ answer, done: true });
      answered = true;
      sheet.closest("dialog").close();
    });
    field.classList.add("-reply");
    return field;
  };
  const asked = await reply(task.ask, task.answer);
  const open = dialog.modal({
    root: el, // in the block: its styles reach the form
    body: form.outerHTML,
    init: (element) => {
      sheet = element.querySelector("form");
      sheet.querySelector(".-reply").replaceWith(asked);
      saved = values(sheet);
      if (needed) dependencies(sheet.querySelector(".-dependencies"), id, { queued, shown });
      element.addEventListener("click", (e) => {
        const made = e.target.closest(".-link"), gone = e.target.closest("[data-unlink]");
        if (made) queued(() => share(made));
        else if (gone) queued(async () => {
          if (!await dialog.confirm(await t`Take the link back? Who has it can no longer open the task.`)) return;
          await api.task.task[id].links[gone.dataset.unlink].delete();
          gone.parentElement.remove();
        });
      });
      sheet.elements.asks?.addEventListener("change", (e) => e.target.closest("fieldset").querySelector("div").hidden = !e.target.checked);
      element.addEventListener("change", (e) => e.target.closest(".-below") ? tick(e.target) : save(sheet));
      // another task opens in place of this one
      element.addEventListener("click", (e) => {
        goTo = e.target.closest("[data-open]")?.dataset.open;
        if (goTo) element.close();
      });
    },
    buttons: [
      // the first one has the focus: closing, never deleting
      { title: lClose, type: "button", action() { this.element.close(); } },
      ...guest && !task.done ? [{ title: lDone, value: "done", type: "button", action() { this.element.close(); } }] : [],
      ...!guest || String(task.created_by) === guest ? [{ title: lDel, value: "delete", type: "button", action() { this.element.close(); } }] : [],
    ],
  });
  // after the dialog's own focus on its first button
  if (focus) setTimeout(() => {
    const at = el.querySelector(`dialog [name="${focus}"]`);
    (at?.matches("fieldset") ? at.querySelector("input") : at)?.focus();
  });
  const chosen = await open;
  if (!answered) await save(sheet); // what changed without a change event yet, e.g. typed and closed with Escape
  if (goTo) {
    setTimeout(() => edit(goTo));
    return false;
  }
  link(null);
  if (answered) return;
  if (chosen === "done") return void await api.task.task[id].patch({ done: true });
  if (chosen !== "delete") return false; // shown already
  await remove(id, sheet.elements.title.value);
}

/** Show a field saved for a moment: the field, its editor, or the group it is one choice of. */
const flash = (field) => {
  const at = field?.closest("fieldset, u2-rte") ?? field;
  at?.classList.remove("-saved");
  void at?.offsetWidth; // to start it again
  at?.classList.add("-saved");
};
const make = (tag, props, ...inside) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...inside);
  return el;
};
/** A link by its name, with the button to take it back. */
const linkRow = ({ id, name }, label) => {
  const row = document.createElement("div"), button = Object.assign(document.createElement("button"), { type: "button", textContent: label });
  button.dataset.unlink = id;
  row.append(name, " ", button);
  return row;
};
/** A button that opens a task's details in place of the ones shown. */
const opener = (id, text, className = "") => {
  const button = Object.assign(document.createElement("button"), { type: "button", className: `u2-unstyle ${className}`.trim(), textContent: text });
  button.dataset.open = id;
  return button;
};
/** A due as the form edits it: its date, its wall time if it has one, and the zone that is in. */
const dueParts = (due) => {
  if (!due.includes("T")) return [due, "", Intl.DateTimeFormat().resolvedOptions().timeZone];
  if (due.includes("[")) return [due.slice(0, 10), due.slice(11, 16), due.slice(due.indexOf("[") + 1, -1)];
  const at = new Date(due).toISOString(); // an instant without its zone: in UTC, as the list shows it
  return [at.slice(0, 10), at.slice(11, 16), "UTC"];
};
/** An option that stays selected in the markup the dialog is built from. */
const option = (text, value, selected) => new Option(text, value, selected, selected);
/** How many tasks an item stands below. */
const ancestors = (item) => {
  let n = 0;
  for (let up = item.parentElement.closest("[data-id]"); up; up = up.parentElement.closest("[data-id]")) n++;
  return n;
};
