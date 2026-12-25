import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

const t = tAll.in("cms.cont.my.tasks");
const dialogs = () => import("@qino/u2/js/dialog/dialog.js");
// u2 elements only export their class: defined here, else the page's u2 (its layout's version) would take it
const editor = () => Promise.all([import("@qino/u2/el/rte/rte.js").then(({ default: U2Rte }) => {
  customElements.get("u2-rte") || customElements.define("u2-rte", U2Rte);
}), import("@qino/u2/js/rte/link.js").catch(() => {})]); // the inline editing of the cms may have brought its own

/** What the details form holds of a task, by the task's own names; the due is put together of date and time. */
const FIELDS = ["title", "description", "repeat", "priority", "estimate", "usr_id", "parent_id"];
/** The estimates to pick from, in minutes. */
const ESTIMATES = [15, 30, 60, 120, 240, 480, 960];
/** The key in the address's hash that names the task whose details are open: `#task=333`, to link to them. */
const HASH = "task";
/** The task the address names, if any. */
const linked = () => new URLSearchParams(location.hash.slice(1)).get(HASH);
/** Name the task in the address, or none, keeping whatever else the hash holds; no new history entry. */
const link = (id) => {
  const hash = new URLSearchParams(location.hash.slice(1));
  id ? hash.set(HASH, id) : hash.delete(HASH);
  history.replaceState(history.state, "", `${location.pathname}${location.search}${hash.size ? `#${hash}` : ""}`);
};

/** How long a task just done stays, fading, before the list shows without it: a click in between opens it again. */
const LEAVE = 5000;

initNode("cont.my.tasks", (el, { signal }) => {
  let later;
  signal.addEventListener("abort", () => clearTimeout(later));
  const reload = () => {
    clearTimeout(later);
    return cms.reloadNode(el.getAttribute("qcms-id"), { done: el.hasAttribute("data-done") });
  };
  /** Show the list anew in a while, not under an open dialog. */
  const reloadSoon = () => {
    clearTimeout(later);
    later = setTimeout(() => el.querySelector("dialog[open]") ? reloadSoon() : reload(), LEAVE);
  };
  /** Run a change, then show the list anew unless it says false; on failure say why and show the list as it is. */
  const run = async (fn, again = true) => {
    try {
      if (await fn() !== false && again) reload();
    } catch (e) {
      console.warn("task", e);
      await (await dialogs()).alert(e?.message || String(e));
      reload();
    }
  };
  const taskOf = (target) => target.closest("[data-id]")?.dataset.id;

  // a title or due date is saved as it changes; done drops the task, and the ones below it, out of the list,
  // unless the done ones are shown: there, unticking opens it again
  el.addEventListener("change", (e) => {
    const id = taskOf(e.target), input = e.target;
    if (input.closest(".-show")) return cms.reloadNode(el.getAttribute("qcms-id"), { done: input.checked });
    if (!id) return;
    if (input.type === "checkbox") return run(async () => {
      // done takes the open tasks below along, unless it repeats: ask first
      const item = input.closest("[data-id]"), bar = item.querySelector(":scope > .-row progress");
      const open = bar ? bar.max - bar.value : 0;
      if (input.checked && open && !item.dataset.repeat && !await (await dialogs()).confirm(await t`Still open below: ${open}. Mark them done too?`)) {
        input.checked = false;
        return false;
      }
      await api.task.task[id].patch({ done: input.checked });
      // done fades out and goes a little later; a repeating one comes back with its next due at once
      if (el.hasAttribute("data-done") || item.dataset.repeat) return;
      item.classList.toggle("-leaving", input.checked);
      reloadSoon();
      return false;
    });
    if (input.matches(".-due")) {
      input.defaultValue = input.value; // the markup knows it has a date: it stays in sight
      return run(() => api.task.task[id].patch({ due: dueOf(input.value, input.dataset.zone) })); // anew: the order and what's overdue or late follow it
    }
    if (!input.matches(".-title")) return;
    const title = input.value.replace(/\s+/g, " ").trim(); // a title is one line, however long
    if (!title) return reload(); // a task keeps a title
    run(() => api.task.task[id].patch({ title }), false);
  }, { signal });

  // Enter ends a title, it doesn't break it
  el.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !e.target.matches?.(".-row .-title")) return;
    e.preventDefault();
    e.target.blur();
  }, { signal });

  el.addEventListener("submit", (e) => {
    if (!e.target.matches(".-new")) return;
    e.preventDefault();
    const title = e.target.elements.title.value.trim();
    if (title) run(() => api.task.tasks.post({ title, parent_id: Number(el.dataset.root ?? 0) }));
  }, { signal });

  el.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act, id = taskOf(e.target);
    if (!act || !id) return;
    if (act === "note") return note(e.target.closest("[data-act]"), id);
    const dialog = await dialogs();
    if (act === "add") {
      const title = (await dialog.prompt(await t`New task`))?.trim();
      if (title) run(() => api.task.tasks.post({ title, parent_id: Number(id) }));
    } else if (act === "edit") edit(dialog, id, e.target.closest("[data-act]").dataset.field);
  }, { signal });

  /** Its description shown below the row, or no longer: to read, its links to follow. */
  const note = (button, id) => run(async () => {
    const row = button.closest(".-row"), open = row.nextElementSibling?.matches(".-description");
    button.ariaExpanded = String(!open);
    if (open) return row.nextElementSibling.remove();
    const box = document.createElement("div");
    box.className = "-description";
    box.setHTML((await api.task.task[id].get()).description);
    row.after(box);
  }, false);

  /** All of a task in one form, the field named `focus` focused: each change saved at once, or the task deleted. */
  const edit = (dialog, id, focus) => run(async () => {
    // from the server, not the list: a task done, or not in it, opens as well; one that can't, unlinked
    const task = await api.task.task[id].get().catch((e) => (link(null), Promise.reject(e)));
    link(id);
    const item = el.querySelector(`.-tree [data-id="${id}"]`), top = el.dataset.root ?? "0", parent = String(task.parent_id);
    const [people, grants, openBelow, doneBelow, above] = await Promise.all([api.task.task[id].people.get(), api.task.task[id].access.get(),
      api.task.tasks.get({ parent_id: Number(id) }), api.task.tasks.get({ parent_id: Number(id), done: true }),
      parent !== top && parent !== "0" ? api.task.task[parent].get().catch(() => null) : null, editor()]);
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
      lNone, lLow, lMed, lHigh, lPrio, lEst, lResp, lNoOne, lTop, lBelow, lShared, lTasksBelow, lDone, lClose, lDel,
    ] = await Promise.all([
      t`Title`, t`Description`, t`Due`, t`Time`, t`Once`, t`Daily`, t`Weekly`, t`Monthly`, t`Yearly`, t`Repeat`,
      t`None`, t`Low`, t`Medium`, t`High`, t`Priority`, t`Estimate`, t`Responsible`, t`No one`, t`At the top`, t`Below`,
      t`Shared with`, t`Tasks below`, t`Done`, t`Close`, t`Delete`,
    ]);
    title.required = true;
    field(lTitle, title);
    const rte = document.createElement("u2-rte"), text = rte.appendChild(document.createElement("textarea"));
    text.name = "description";
    text.textContent = task.description;
    field(lDesc, rte);
    // a date, and a time if it is to be at one: in the zone it has, else the browser's
    const [date, time, zone] = dueParts(task.due);
    field(lDue, input("due", date, "date"));
    field(lTime, input("time", time, "time"));
    const rules = [["", lOnce], ["FREQ=DAILY", lDaily], ["FREQ=WEEKLY", lWeekly],
      ["FREQ=MONTHLY", lMonthly], ["FREQ=YEARLY", lYearly]];
    if (!rules.some(([rule]) => rule === task.repeat)) rules.push([task.repeat, task.repeat]);
    field(lRepeat, select("repeat", rules, task.repeat));
    // three levels, one click each, marked as in the list; one set finer elsewhere stays as it is
    const levels = [["0", lNone, lNone], ["33", "!", lLow], ["67", "!!", lMed], ["100", "!!!", lHigh]];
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
    const groups = el.querySelector("template.-groups").content.cloneNode(true);
    for (const box of groups.querySelectorAll("input")) box.defaultChecked = had.has(box.name);
    if (groups.firstElementChild) group(lShared, { name: "shared" }).append(groups);
    // the tasks right below, open and done: ticked off here too, or opened
    if (openBelow.length || doneBelow.length) {
      const below = group(lTasksBelow, { className: "-below" });
      for (const sub of [...openBelow, ...doneBelow]) {
        const box = Object.assign(document.createElement("input"), { type: "checkbox", value: sub.id, defaultChecked: !!sub.done });
        box.setAttribute("aria-label", lDone);
        below.appendChild(Object.assign(document.createElement("div"), { className: sub.done ? "-done" : "" })).append(box, " ", opener(sub.id, sub.title));
      }
    }

    // each change is saved as it is made, one after the other, and the list behind shows it at once
    let saved, queue = Promise.resolve(), sheet, goTo;
    const values = (f) => {
      const data = new FormData(f);
      return { ...Object.fromEntries(FIELDS.map((key) => [key, data.get(key)])), title: data.get("title").trim(),
        due: data.get("due") && data.get("time") ? `${data.get("due")}T${data.get("time")}` : data.get("due") };
    };
    const queued = (fn) => queue = queue.then(fn).catch(async (e) => {
      console.warn("task", e);
      await dialog.alert(e?.message || String(e));
    });
    const shown = (fields) => {
      if (!fields.length) return;
      cms.reloadPart(el.getAttribute("qcms-id"), "list", { done: el.hasAttribute("data-done") });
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
          [key, key === "due" ? dueOf(next.due, zone) : typeof task[key] === "number" ? Number(next[key]) : next[key]])));
      }
      saved = next;
      shown([...fields, ...keys.map((key) => f.querySelector(`[name="${key}"]`))]);
    });
    /** A task below ticked off or opened again. */
    const tick = (box) => queued(async () => {
      await api.task.task[box.value].patch({ done: box.checked });
      box.parentElement.classList.toggle("-done", box.checked);
      shown([box]);
    });
    const open = dialog.modal({
      root: el, // in the block: its styles reach the form
      body: form.outerHTML,
      init: (element) => {
        sheet = element.querySelector("form");
        saved = values(sheet);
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
        { title: lDel, type: "button", action() { this.value = "delete"; this.element.close(); } },
      ],
    });
    // after the dialog's own focus on its first button
    if (focus) setTimeout(() => {
      const at = el.querySelector(`dialog [name="${focus}"]`);
      (at?.matches("fieldset") ? at.querySelector("input") : at)?.focus();
    });
    const chosen = await open;
    await save(sheet); // what changed without a change event yet, e.g. typed and closed with Escape
    if (goTo) {
      setTimeout(() => edit(dialog, goTo));
      return false;
    }
    link(null);
    if (chosen !== "delete" || !await dialog.confirm(await t`Delete this task and the tasks below it?`)) return false; // shown already
    return api.task.task[id].delete();
  });

  // a linked task opens in the first such block on the page: on load, and when the hash changes
  const follow = async () => {
    const id = linked();
    if (!id || el !== document.querySelector('[qcms-mod="cont.my.tasks"]') || el.querySelector("dialog[open]")) return;
    edit(await dialogs(), id);
  };
  follow();
  addEventListener("hashchange", follow, { signal });
});

/** Show a field saved for a moment: the field, its editor, or the group it is one choice of. */
const flash = (field) => {
  const at = field?.closest("fieldset, u2-rte") ?? field;
  at?.classList.remove("-saved");
  void at?.offsetWidth; // to start it again
  at?.classList.add("-saved");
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
/** A due as the server takes it: a date as it is, a time with its `zone`. */
const dueOf = (value, zone) => value.includes("T") ? `${value}[${zone}]` : value;
/** An option that stays selected in the markup the dialog is built from. */
const option = (text, value, selected) => new Option(text, value, selected, selected);
/** How many tasks an item stands below. */
const ancestors = (item) => {
  let n = 0;
  for (let up = item.parentElement.closest("[data-id]"); up; up = up.parentElement.closest("[data-id]")) n++;
  return n;
};
