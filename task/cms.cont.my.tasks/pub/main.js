import { api } from "@qino/pub/api.js";
import { t as tAll } from "@qino/pub/t.js";
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

const t = tAll.in("cms.cont.my.tasks");
const dialogs = () => import("@qino/u2/js/dialog/dialog.js");

initNode("cont.my.tasks", (el, { signal }) => {
  const reload = () => cms.reloadNode(el.getAttribute("qcms-id"), { done: el.hasAttribute("data-done") });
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
    if (input.type === "checkbox") return run(() => api.task[id].patch({ done: input.checked }));
    if (input.matches(".-due")) return run(() => api.task[id].patch({ due: input.value }), false);
    if (!input.matches(".-title")) return;
    if (!input.value.trim()) return reload(); // a task keeps a title
    run(() => api.task[id].patch({ title: input.value.trim() }), false);
  }, { signal });

  el.addEventListener("submit", (e) => {
    if (!e.target.matches(".-new")) return;
    e.preventDefault();
    const title = e.target.elements.title.value.trim();
    if (title) run(() => api.task.post({ title }));
  }, { signal });

  el.addEventListener("click", async (e) => {
    const act = e.target.closest("[data-act]")?.dataset.act, id = taskOf(e.target);
    if (!act || !id) return;
    const dialog = await dialogs();
    if (act === "add") {
      const title = (await dialog.prompt(await t`New task`))?.trim();
      if (title) run(() => api.task.post({ title, parent_id: Number(id) }));
    } else if (act === "remove") {
      if (await dialog.confirm(await t`Delete this task and the tasks below it?`)) run(() => api.task[id].delete());
    } else if (act === "share") share(dialog, id);
    else if (act === "assign") assign(dialog, id);
    else if (act === "move") move(dialog, id);
    else if (act === "repeat") repeat(dialog, id);
  }, { signal });

  /** Who is responsible: one of those who may edit it, or no one. */
  const assign = (dialog, id) => run(async () => {
    const now = el.querySelector(`[data-id="${id}"]`).dataset.usr;
    const people = [{ id: 0, name: await t`No one` }, ...await api.task[id].people.get()];
    const select = document.createElement("select");
    select.name = "usr";
    for (const p of people) select.append(option(p.name, p.id, String(p.id) === now));
    const chosen = await dialog.form(`<label>${await t`Responsible`} ${select.outerHTML}</label>`);
    if (!chosen || chosen.usr === now) return false;
    await api.task[id].patch({ usr_id: Number(chosen.usr) });
  });

  /** Below which task it stands: any in the list but itself and the ones below it, or the top. */
  const move = (dialog, id) => run(async () => {
    const item = el.querySelector(`[data-id="${id}"]`), now = item.parentElement.closest("[data-id]")?.dataset.id ?? "0";
    const select = document.createElement("select");
    select.name = "parent";
    select.append(option(await t`At the top`, "0", now === "0"));
    for (const other of el.querySelectorAll(".-tree [data-id]")) {
      if (item.contains(other)) continue;
      const title = other.querySelector(".-title").value;
      select.append(option("\u2003".repeat(ancestors(other) + 1) + title, other.dataset.id, other.dataset.id === now));
    }
    const chosen = await dialog.form(`<label>${await t`Move below`} ${select.outerHTML}</label>`);
    if (!chosen || chosen.parent === now) return false;
    await api.task[id].patch({ parent_id: Number(chosen.parent) });
  });
  /** How often it comes back: one of the usual rules, the one it has, or not at all. */
  const repeat = (dialog, id) => run(async () => {
    const now = el.querySelector(`[data-id="${id}"]`).dataset.repeat;
    const rules = [["", await t`Once`], ["FREQ=DAILY", await t`Daily`], ["FREQ=WEEKLY", await t`Weekly`],
      ["FREQ=MONTHLY", await t`Monthly`], ["FREQ=YEARLY", await t`Yearly`]];
    if (!rules.some(([rule]) => rule === now)) rules.push([now, now]);
    const select = document.createElement("select");
    select.name = "rule";
    for (const [rule, label] of rules) select.append(option(label, rule, rule === now));
    const chosen = await dialog.form(`<label>${await t`Repeat`} ${select.outerHTML}</label><p>${await t`Ticked off, it comes back at its next time.`}</p>`);
    if (!chosen || chosen.rule === now) return false;
    await api.task[id].patch({ repeat: chosen.rule });
  });

  /** An option that stays selected in the markup the dialog is built from. */
  const option = (text, value, selected) => new Option(text, value, selected, selected);
  /** How many tasks an item stands below. */
  const ancestors = (item) => {
    let n = 0;
    for (let up = item.parentElement.closest("[data-id]"); up; up = up.parentElement.closest("[data-id]")) n++;
    return n;
  };

  /** Which of one's groups the task is shared with: a checkbox each. */
  const share = (dialog, id) => run(async () => {
    const had = new Set((await api.task[id].access.get()).map((g) => String(g.grp_id)));
    const body = el.querySelector("template.-groups").content.cloneNode(true);
    for (const box of body.querySelectorAll("input")) box.toggleAttribute("checked", had.has(box.name));
    const wrap = document.createElement("div");
    wrap.append(body);
    const chosen = await dialog.form(`<p>${await t`Share with your groups; they may edit it and the tasks below it.`}</p>${wrap.innerHTML}`);
    if (!chosen) return false;
    for (const box of wrap.querySelectorAll("input")) {
      const want = box.name in chosen;
      if (want !== had.has(box.name)) await api.task[id].access[box.name].put({ access: want ? 2 : 0 });
    }
  });
});
