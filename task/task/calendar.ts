import { dateRange, isDate, validateRange } from "@qino/qino/calendar";

import { tasks } from "./mod.ts";

import type { Entry, Source } from "@qino/qino/calendar";

/** A day around the period: a timestamp's own date may lie a day off the viewer's. */
const widen = (date: string, days: number) => Temporal.PlainDate.from(date).add({ days }).toString();

/** The open tasks the viewer sees that are due in the period, or without a due start in it: a date as a whole day, a timestamp as a moment. */
export const calendar: Source = {
  title: { en: "Tasks", de: "Aufgaben" },
  color: "yellow",
  async query(ctx, period) {
    const { start, end } = dateRange(period);
    const list = await tasks(ctx.app, ctx.userId, { due: { start: widen(start, -1), end: widen(end, 1) } });
    return list.flatMap((task): Entry[] => {
      const at = task.due || task.start;
      try {
        const range = isDate(at) ? { start: at, end: widen(at, 1) } : { start: at, end: at };
        validateRange(range);
        return [{ id: String(task.id), title: task.title, ...range }];
      } catch {
        return []; // a due the calendar can't read, e.g. a time without its zone
      }
    });
  },
};
