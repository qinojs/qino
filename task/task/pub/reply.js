import { api } from "@qino/pub/api.js";
import { question } from "./question.js";

/** How long the pointer rests on a checkbox before it opens, and is away before it closes, in ms. */
const OPEN = 250, CLOSE = 400;

/**
 * The questions in a list in `el` answered right there, their checkboxes holding what they ask (`data-ask`): on hover of the checkbox, or a first click on it, what there is to
 * answer opens below its row, the title in sight; another click ticks it off without an answer. `answered` is called then.
 * The sheet stands at the end of `el`, so a list in it may be shown anew.
 */
export function replies(el, { signal, answered }) {
  const sheet = Object.assign(document.createElement("div"), { className: "task-reply", popover: "auto" });
  el.append(sheet);
  const boxOf = (e) => e.target.closest?.("input[data-ask]:not(:checked)");
  /** The row something is in: the task itself, without the ones below it. */
  const rowOf = (at) => at.closest?.(".-row, [data-id]");
  const idOf = (at) => at.closest("[data-id]").dataset.id;
  const shown = () => sheet.matches(":popover-open");
  /** Whether the pointer is where the sheet stays: on it, or on the row it belongs to. */
  const stays = ({ target }) => shown() && (sheet.contains(target) || !!rowOf(target) && idOf(target) === id);
  let id, timer, before;

  const open = async (box, focus) => {
    clearTimeout(timer);
    const mine = id = idOf(box);
    const [{ Placer }, field] = await Promise.all([import("@qino/u2/js/Placer/Placer.js"), question({ ask: JSON.parse(box.dataset.ask), answer: "" }, async (answer) => {
      await api.task.task[mine].patch({ answer, done: true });
      sheet.hidePopover();
      sheet.replaceChildren(); // no draft any more
      answered();
    })]);
    if (mine !== id || !box.isConnected) return; // another one by now
    sheet.replaceChildren(field);
    sheet.showPopover();
    const { left, right, width } = box.getBoundingClientRect(), { top, bottom, height } = rowOf(box).getBoundingClientRect();
    new Placer(sheet, { x: "prepend", y: "after" }).toClientRect({ left, right, width, top, bottom, height });
    if (focus) sheet.querySelector("button, textarea").focus();
  };
  const close = () => {
    clearTimeout(timer);
    // not from under someone writing
    timer = setTimeout(() => {
      if (sheet.contains(document.activeElement) || sheet.querySelector("textarea")?.value) return;
      id = undefined;
      if (shown()) sheet.hidePopover();
    }, CLOSE);
  };

  sheet.addEventListener("toggle", () => shown() || sheet.replaceChildren()); // dismissed, a draft goes too

  el.addEventListener("pointerover", (e) => {
    if (stays(e)) return clearTimeout(timer);
    const box = e.pointerType === "mouse" && boxOf(e);
    if (!box) return;
    clearTimeout(timer);
    timer = setTimeout(() => open(box), OPEN);
  }, { signal });
  el.addEventListener("pointerout", (e) => {
    if (e.pointerType === "mouse" && (boxOf(e) || stays(e))) close();
  }, { signal });
  // the pointer down already closes it: whether it was open is to know before
  el.addEventListener("pointerdown", () => { before = shown() && id; }, { signal, capture: true });
  el.addEventListener("click", (e) => {
    const box = e.target.closest?.("input[data-ask]");
    if (!box?.checked) return; // opened again
    const was = e.detail ? before : shown() && id; // no pointer: by key
    if (was === idOf(box)) return;
    e.preventDefault();
    open(box, !e.detail);
  }, { signal });
}
