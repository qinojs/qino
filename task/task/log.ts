import { createHash } from "node:crypto";
import { unixTime } from "@qino/qino";

import type { App } from "@qino/qino";

/** What a user changed about a task, by field; besides those of a task, "added". Values as text, empty for none; a description only as its hash. */
export type Entry = { id: number; task_id: number; usr_id: number; time: number; field: string; old: string; new: string };

/** Within this, in seconds, a user's changes to a field are one, from the first value to the last: none if it is as before. */
export const WITHIN = 3600;
/** For how long the log is kept, in seconds. */
export const KEPT = 90 * 86400;

/** The writes under way, one after the other. */
const writing = new WeakMap<App, Promise<void>>();
/** Resolves once what was changed so far is in the log. */
export const logged = (app: App): Promise<void> => writing.get(app) ?? Promise.resolve();

/** How much of a value the log holds, as its column does. */
const MAX = 255;
const text = (field: string, value: unknown) =>
  !value ? "" : field === "description" ? createHash("sha256").update(String(value)).digest("hex") : String(value).slice(0, MAX);

/** Note what `usrId` changed about a task, each field from its old value to the new one. In the background: who changes a task doesn't wait. */
export function log(app: App, usrId: number, id: number, fields: Record<string, [old: unknown, now: unknown]>): void {
  const time = unixTime(), table = app.db.table("task_log");
  const write = async () => {
    for (const [field, values] of Object.entries(fields)) {
      const [old, now] = values.map((value) => text(field, value));
      const last = await app.db.row<Entry>`SELECT * FROM task_log WHERE task_id = ${id} AND field = ${field} ORDER BY id DESC LIMIT 1`;
      if (last && Number(last.usr_id) === usrId && last.time > time - WITHIN) {
        await (last.old === now ? table.delete(last.id) : table.update({ id: last.id, new: now, time }));
      } else if (old !== now) await table.insert({ task_id: id, usr_id: usrId, time, field, old, new: now });
    }
  };
  writing.set(app, logged(app).then(write).catch((e) => console.error("[task] log", e)));
}
