import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";
import { initNode } from "@qino/m/cms/pub/js/cms.js";
import { replies } from "../../task/pub/reply.js";
import { watch } from "../../task/pub/watch.js";

const NAME = "cms.cont.my.tasks";
const t = tAll.in(NAME);
const dialogs = () => import("@qino/u2/js/dialog/dialog.js");
/** The key in the address's hash that names the task whose details are open: `#task=333`, to link to them. */
export const HASH = "task";
/** The task the address names, if any. */
const linked = () => new URLSearchParams(location.hash.slice(1)).get(HASH);
/** The list shows a task just done for some seconds more: how long until it is asked for without it, in ms. */
const LEAVE = 6000;
/** How long a blink takes, as in main.css, in ms. */
const BLINK = 800;
/** How long a change waits, while one is typing, before it tries again to show, in ms. */
const BUSY = 1000;
/** How long to wait for the next letter of a search, in ms. */
const TYPE = 200;

initNode("cont.my.tasks", (el, { signal }) => tree(el, { signal,
  part: (name, vars) => api.cms.node(el.getAttribute("qcms-id")).html.part(name).post({ vars }) }));

/** Make the block `el` one to work on, until `signal` aborts; `part(name, vars)` resolves with a part of it anew: its `list`, by what `vars` says, or the `people` to filter by. */
export function tree(el, { signal, part }) {
  const taskOf = (target) => target.closest("[data-id]")?.dataset.id;
  const list = el.querySelector("[cms-part=list]");
  if (!list) return; // signed out
  const row = (id) => list.querySelector(`[data-id="${id}"] > .-row`);
  /** What the row of each task says, as the server gave it; not what it tells of the tasks below: those blink themselves. */
  const says = (root) => new Map(Array.from(root.querySelectorAll(".-tree .-row"), (row) =>
    [taskOf(row), row.innerHTML.replace(/<(progress|output|u2-ico|u2-time)[^]*?<\/\1>|<button[^>]* -fold\b[^>]*><\/button>/g, "")]));
  let said = says(list), last, later, running, again;
  signal.addEventListener("abort", () => clearTimeout(later));

  /** The tasks folded in with something changed in there since. */
  const news = new Set();
  /** Fold the tasks below one in, or out again. */
  const fold = (id, shut) => {
    const button = row(id)?.querySelector(".-fold");
    if (!button) return;
    row(id).parentElement.classList.toggle("-closed", shut);
    button.ariaExpanded = String(!shut);
    if (!shut) news.delete(id);
    button.classList.toggle("-news", news.has(id));
  };
  /** As `fold()`, by hand: kept for the user, on the server. */
  const refold = (id, shut) => {
    fold(id, shut);
    const kept = api.core["ctx-settings"]([NAME, "closed", id]);
    return shut ? kept.put({ value: 1 }) : kept.delete();
  };
  /** The row a change of a task shows on: its own, or the one it is folded into, which has news then. */
  const shownOn = (id) => {
    let item = row(id).parentElement;
    for (let up; up = item.parentElement.closest(".-closed"); item = up) news.add(up.dataset.id);
    return item.dataset.id;
  };

  const filter = el.querySelector(".-filter"); // none for a guest
  const get = async () => {
    const { search, usr_id, done } = filter?.elements ?? {};
    return String(await part("list", filter ? { search: search.value.trim(), usr_id: usr_id.value, done: done.checked } : { done: el.hasAttribute("data-done") }));
  };
  let asked = 0, wait;
  signal.addEventListener("abort", () => clearTimeout(wait));
  /** Another list, not one changed: nothing blinks. The last one asked for counts. */
  const another = async () => {
    const mine = ++asked, html = await get();
    if (mine !== asked) return false;
    list.innerHTML = html;
    [said, last] = [says(list), html.replace(/--age:\d+s/g, "")];
    return false;
  };

  /** Whether one is typing, which the list shown anew would take away. */
  const typing = () => list.querySelector(".-new input")?.value || list.querySelector(":is(.-title, .-due):focus");
  /** The list anew, if it changed: what changed blinks as it was, then as it is, what is new grows into its place. The same for who did it and who watches. */
  const refresh = async () => {
    const mine = asked, html = await get();
    if (mine !== asked) return again = true;
    const now = html.replace(/--age:\d+s/g, "");
    if (now === last) return;
    const next = document.createElement("template");
    next.innerHTML = html;
    // changed or gone; not what had faded
    const saying = says(next.content), changed = new Set([...said.keys()]
      .filter((id) => saying.get(id) !== said.get(id) && (saying.has(id) || !row(id).closest(".-leaving"))).map(shownOn));
    for (const id of changed) row(id).classList.add("-changed");
    if (changed.size) await new Promise((done) => setTimeout(done, BLINK));
    if (typing() || mine !== asked) return again = true;
    const at = list.contains(document.activeElement) && document.activeElement, on = at && taskOf(at);
    const open = Array.from(list.querySelectorAll(".-noted[aria-expanded=true]"), taskOf);
    const shut = new Set(Array.from(list.querySelectorAll(".-closed"), taskOf));
    list.replaceChildren(next.content);
    for (const id of said.keys()) fold(id, shut.has(id)); // as here by now, not as when asked for
    for (const id of saying.keys()) {
      if (said.has(id)) continue;
      const on = shownOn(id);
      on === id ? row(id).classList.add("-added") : changed.add(on);
    }
    for (const id of changed) row(id)?.classList.add("-changed");
    for (const id of news) fold(id, true);
    for (const id of open) {
      const button = row(id)?.querySelector(".-noted");
      if (button) note(button, id);
    }
    if (at) (on ? row(on)?.querySelector(at.matches(".-fold") ? ".-fold" : ".-check input") : list.querySelector(".-new input"))?.focus();
    [said, last] = [saying, now];
  };
  /** Someone changed a task, e.g. an agent, or this page: show it, one after the other, once one isn't typing. */
  const live = async () => {
    clearTimeout(later);
    again = true;
    if (running) return;
    running = true;
    try {
      while (again && !typing()) {
        again = false;
        await refresh();
      }
    } catch (e) {
      console.warn("task", e); // the next change tries again
    }
    running = false;
    // once a task just done has faded, the list without it
    if (again || list.querySelector(".-leaving")) later = setTimeout(live, again ? BUSY : LEAVE);
  };
  /** The list as the server has it, what was typed here undone. */
  const undo = () => {
    last = undefined;
    live();
  };
  if (list.querySelector(".-leaving")) later = setTimeout(live, LEAVE);
  watch(live, signal);

  /** Run a change, then show the list anew unless it says false; on failure say why and show the list as it is. */
  const run = async (fn) => {
    try {
      if (await fn() !== false) live();
    } catch (e) {
      console.warn("task", e);
      await (await dialogs()).alert(e?.message || String(e));
      undo();
    }
  };

  replies(el, { signal, answered: live });

  // a title or due date is saved as it changes; done drops the task, and the ones below it, out of the list,
  // unless the done ones are shown: there, unticking opens it again
  el.addEventListener("change", (e) => {
    const id = taskOf(e.target), input = e.target;
    if (input.closest(".-show")) {
      el.toggleAttribute("data-done", input.checked);
      return run(another);
    }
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
    });
    if (input.matches(".-due")) {
      input.defaultValue = input.value; // the markup knows it has a date: it stays in sight
      return run(() => api.task.task[id].patch({ due: dueOf(input.value, input.dataset.zone) })); // the order and what's overdue or late follow it
    }
    if (!input.matches(".-title")) return;
    const title = input.value.replace(/\s+/g, " ").trim(); // a title is one line, however long
    if (!title) return undo(); // a task keeps a title
    run(() => api.task.task[id].patch({ title }));
  }, { signal });

  if (filter) {
    const fields = filter.querySelector(".-fields"), button = filter.querySelector("button"), { search, usr_id } = filter.elements;
    let peopled;
    /** Show the fields to filter by, or put them away: what they filtered goes with them, so nothing stays hidden unseen. */
    const toggle = (open) => {
      fields.hidden = !open;
      button.ariaExpanded = String(open);
      if (open) {
        search.focus();
        peopled ??= part("people").then((html) => usr_id.insertAdjacentHTML("beforeend", String(html))).catch((e) => {
          peopled = undefined; // the next time tries again
          console.warn("task", e);
        });
        return;
      }
      button.focus();
      clearTimeout(wait);
      const used = search.value || usr_id.value || filter.elements.done.checked;
      search.value = usr_id.value = "";
      filter.elements.done.checked = false;
      if (used) run(another);
    };
    if (filter.elements.done.checked) toggle(true);
    button.addEventListener("click", () => toggle(fields.hidden), { signal });
    filter.addEventListener("input", (e) => {
      clearTimeout(wait);
      wait = setTimeout(() => run(another), e.target === search ? TYPE : 0);
    }, { signal });
    filter.addEventListener("submit", (e) => e.preventDefault(), { signal });
    filter.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || fields.hidden) return;
      e.preventDefault();
      toggle(false);
    }, { signal });
  }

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
    if (!title) return;
    e.target.reset(); // ready for the next one
    run(() => api.task.tasks.post({ title, parent_id: Number(el.dataset.root ?? 0) }));
  }, { signal });

  el.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act, id = taskOf(e.target);
    if (!act || !id) return;
    if (act === "fold") return run(async () => {
      await refold(id, e.target.ariaExpanded === "true");
      return false;
    });
    if (act === "note") return note(e.target.closest("[data-act]"), id);
    const dialog = await dialogs();
    if (act === "add") {
      const title = (await dialog.prompt(await t`New task`))?.trim();
      if (title) run(async () => {
        await api.task.tasks.post({ title, parent_id: Number(id) });
        if (row(id)?.closest(".-closed")) await refold(id, false); // to see it
      });
    } else if (act === "edit") edit(id, e.target.closest("[data-act]").dataset.field);
  }, { signal });

  /** Its description shown below the row, or no longer: to read, its links to follow. */
  const note = (button, id) => run(async () => {
    const row = button.closest(".-row"), open = row.nextElementSibling?.matches(".-description");
    button.ariaExpanded = String(!open);
    if (open) {
      row.nextElementSibling.remove();
      return false;
    }
    const box = document.createElement("div");
    box.className = "-description";
    box.setHTML((await api.task.task[id].get()).description);
    row.after(box);
    return false;
  });

  /** All of a task in one form, the field named `focus` focused: loaded once it first opens. */
  const edit = (id, focus) => run(async () => (await import("./details.js")).details(el, id, { focus, live, edit, remove }));

  /** Delete a task, with a line to bring it back: until the next one, or the page is left. */
  const remove = async (id, title) => {
    await api.task.task[id].delete();
    el.querySelector(":scope > .-gone")?.remove();
    const line = Object.assign(document.createElement("p"), { className: "-gone", role: "status" });
    const button = Object.assign(document.createElement("button"), { type: "button", textContent: await t`Undo` });
    line.append(await t`Deleted: ${title}`, " ", button);
    button.addEventListener("click", () => run(async () => {
      await api.task.task[id].restore.post();
      line.remove();
    }));
    list.before(line);
  };


  // a linked task opens in the first such block on the page: on load, and when the hash changes
  const follow = async () => {
    const id = linked();
    const first = document.querySelector('[qcms-mod="cont.my.tasks"]'); // none on a link's page
    if (!id || first && el !== first || el.querySelector("dialog[open]")) return;
    edit(id);
  };
  follow();
  addEventListener("hashchange", follow, { signal });
}

/** A due as the server takes it: a date as it is, a time with its `zone`. */
export const dueOf = (value, zone) => value.includes("T") ? `${value}[${zone}]` : value;
