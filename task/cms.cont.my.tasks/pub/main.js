import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

const t = tAll.in("cms.cont.my.tasks");
const dialogs = () => import("@qino/u2/js/dialog/dialog.js");
const editor = () => import("@qino/u2/el/rte/rte.js");

/** How long a task just done stays, fading, before the list shows without it: a click in between opens it again. */
const LEAVE = 5000;

initNode("cont.my.tasks", (el, { signal }) => {
  let later;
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

  // the date fields of a kind as wide as the widest, in the font they end up in: Firefox sizes them to their content
  document.fonts.ready.then(() => {
    for (const type of ["date", "datetime-local"]) {
      const widths = [...el.querySelectorAll(`.-row .-due[type=${type}]`)].map((input) => input.getBoundingClientRect().width);
      if (widths.length) el.style.setProperty(`--due-${type}`, `${Math.max(...widths)}px`);
    }
  });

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
      await api.task[id].patch({ done: input.checked });
      // done fades out and goes a little later; a repeating one comes back with its next due at once
      if (el.hasAttribute("data-done") || item.dataset.repeat) return;
      item.classList.toggle("-leaving", input.checked);
      reloadSoon();
      return false;
    });
    if (input.matches(".-due")) {
      input.defaultValue = input.value; // the markup knows it has a date: it stays in sight
      return run(() => api.task[id].patch({ due: dueOf(input.value, input.dataset.zone) })); // anew: the order and what's overdue or late follow it
    }
    if (!input.matches(".-title")) return;
    const title = input.value.replace(/\s+/g, " ").trim(); // a title is one line, however long
    if (!title) return reload(); // a task keeps a title
    run(() => api.task[id].patch({ title }), false);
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
    if (title) run(() => api.task.post({ title, parent_id: Number(el.dataset.root ?? 0) }));
  }, { signal });

  el.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act, id = taskOf(e.target);
    if (!act || !id) return;
    const dialog = await dialogs();
    if (act === "add") {
      const title = (await dialog.prompt(await t`New task`))?.trim();
      if (title) run(() => api.task.post({ title, parent_id: Number(id) }));
    } else if (act === "edit") edit(dialog, id, e.target.closest("[data-act]").dataset.field);
  }, { signal });

  /** All of a task in one form, the field named `focus` focused: saved at once, or the task deleted. */
  const edit = (dialog, id, focus) => run(async () => {
    const item = el.querySelector(`[data-id="${id}"]`), row = item.querySelector(":scope > .-row");
    const top = el.dataset.root ?? "0", parent = item.parentElement.closest("[data-id]")?.dataset.id ?? top;
    const [people, grants] = await Promise.all([api.task[id].people.get(), api.task[id].access.get(), editor()]);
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

    const title = input("title", row.querySelector(".-title").value);
    title.required = true;
    field(await t`Title`, title);
    const description = item.querySelector(":scope > template.-description")?.innerHTML ?? "";
    const rte = document.createElement("u2-rte"), text = document.createElement("textarea");
    text.name = "description";
    text.textContent = description;
    rte.append(text);
    field(await t`Description`, rte);
    // a date, and a time if it is to be at one: in the zone it has, else the browser's
    const due = row.querySelector(".-due"), zone = due.dataset.zone || Intl.DateTimeFormat().resolvedOptions().timeZone;
    const [date, time = ""] = due.value.split("T");
    field(await t`Due`, input("due", date, "date"));
    field(await t`Time`, input("time", time, "time"));
    const rules = [["", await t`Once`], ["FREQ=DAILY", await t`Daily`], ["FREQ=WEEKLY", await t`Weekly`],
      ["FREQ=MONTHLY", await t`Monthly`], ["FREQ=YEARLY", await t`Yearly`]];
    if (!rules.some(([rule]) => rule === item.dataset.repeat)) rules.push([item.dataset.repeat, item.dataset.repeat]);
    field(await t`Repeat`, select("repeat", rules, item.dataset.repeat));
    field(await t`Responsible`, select("usr", [["0", await t`No one`], ...people.map((p) => [String(p.id), p.name])], item.dataset.usr));
    const places = [[top, await t`At the top`]];
    for (const other of el.querySelectorAll(".-tree [data-id]")) {
      if (item.contains(other)) continue; // not below itself
      places.push([other.dataset.id, " ".repeat(ancestors(other) + 1) + other.querySelector(".-title").value]);
    }
    field(await t`Below`, select("parent", places, parent));
    const groups = el.querySelector("template.-groups").content.cloneNode(true);
    if (groups.querySelector("input")) {
      const set = document.createElement("fieldset");
      set.name = "shared";
      set.append(Object.assign(document.createElement("legend"), { textContent: await t`Shared with` }), groups);
      for (const box of set.querySelectorAll("input")) box.defaultChecked = had.has(box.name);
      form.append(set);
    }

    // Save needs a valid form; Delete and Cancel close it as it is
    const open = dialog.modal({
      root: el, // in the block: its styles reach the form
      body: form.outerHTML,
      buttons: [
        { title: await t`Save`, action() { const f = this.element.querySelector("form"); if (f.checkValidity()) this.value = new FormData(f); } },
        { title: await t`Delete`, type: "button", action() { this.value = "delete"; this.element.close(); } },
        { title: await t`Cancel`, type: "button", action() { this.element.close(); } },
      ],
    });
    // after the dialog's own focus on its first button
    if (focus) setTimeout(() => {
      const at = el.querySelector(`dialog [name="${focus}"]`);
      (at?.matches("fieldset") ? at.querySelector("input") : at)?.focus();
    });
    const chosen = await open;
    if (!chosen) return false;
    if (chosen === "delete") {
      if (!await dialog.confirm(await t`Delete this task and the tasks below it?`)) return false;
      return api.task[id].delete();
    }
    // sharing first: who may be responsible can depend on it
    for (const box of form.querySelectorAll("fieldset input")) {
      const want = chosen.has(box.name);
      if (want !== had.has(box.name)) await api.task[id].access[box.name].put({ access: want ? 2 : 0 });
    }
    const now = { title: title.defaultValue, description, due: due.value, repeat: item.dataset.repeat, usr_id: item.dataset.usr, parent_id: parent };
    const next = { title: chosen.get("title").trim(), description: chosen.get("description"), due: chosen.get("due") && chosen.get("time") ? `${chosen.get("due")}T${chosen.get("time")}` : chosen.get("due"), repeat: chosen.get("repeat"), usr_id: chosen.get("usr"), parent_id: chosen.get("parent") };
    const change = Object.fromEntries(Object.entries(next).filter(([key, value]) => value !== now[key])
      .map(([key, value]) => [key, key.endsWith("_id") ? Number(value) : key === "due" ? dueOf(value, zone) : value]));
    if (Object.keys(change).length) await api.task[id].patch(change);
  });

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
});
