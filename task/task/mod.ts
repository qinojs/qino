// deno-lint-ignore-file no-explicit-any
import { sql, unixTime } from "@qino/qino";

import type { App } from "@qino/qino";

export type Task = { id: number; parent_id: number; usr_id: number; title: string; due: string; done: number; sort: number; created: number };
/** What a caller may change; `done` true stamps the time, on the open tasks below it too, false opens only it again; `parent_id` moves it, last among its new siblings. */
export type Change = { title?: string; due?: string; done?: boolean; parent_id?: number };

/** A user's tasks, open ones by default: the due first, then in their order. */
export const tasks = (app: App, usrId: number, { done = false } = {}): Promise<Task[]> =>
  app.db.query`SELECT * FROM task WHERE usr_id = ${usrId} AND ${done ? sql`done > 0` : sql`done = 0`}
    ORDER BY due = '', due, sort, id` as any;

/** A new task of `usrId`, last among its siblings. Resolves with its id; undefined if the parent isn't theirs. */
export async function add(app: App, usrId: number, { title, due = "", parent_id = 0 }: Change & { title: string }): Promise<number | undefined> {
  if (!await own(app, usrId, parent_id)) return;
  const sort = await last(app, usrId, parent_id);
  return Number(await app.db.table("task").insert({ usr_id: usrId, parent_id, title, due, done: 0, sort, created: unixTime() }));
}

/** Change a task of `usrId`, only the given fields. Resolves false if it isn't theirs, or the new parent isn't or lies below it. */
export async function set(app: App, usrId: number, id: number, { done, ...change }: Change): Promise<boolean> {
  if (!id || !await own(app, usrId, id)) return false;
  const { parent_id } = change;
  if (parent_id !== undefined) {
    if (!await own(app, usrId, parent_id) || await below(app, parent_id, id)) return false;
    Object.assign(change, { sort: await last(app, usrId, parent_id) });
  }
  const now = unixTime();
  await app.db.table("task").update({ id, ...change, ...(done !== undefined && { done: done ? now : 0 }) });
  if (done) {
    const ids = await app.db.col`WITH RECURSIVE sub(id) AS (SELECT id FROM task WHERE parent_id = ${id}
      UNION ALL SELECT task.id FROM task JOIN sub ON task.parent_id = sub.id) SELECT id FROM sub`;
    if (ids.length) await app.db.query`UPDATE task SET done = ${now} WHERE usr_id = ${usrId} AND done = 0 AND id IN (${sql.join(ids.map((i) => sql`${i}`), ",")})`;
  }
  return true;
}

/** Delete a task of `usrId` and the tasks below it. Resolves false if it isn't theirs. */
export async function remove(app: App, usrId: number, id: number): Promise<boolean> {
  return !!id && await own(app, usrId, id) && await app.db.table("task").delete(id);
}

/** The sort for a new last child of `parent_id`. */
async function last(app: App, usrId: number, parent_id: number): Promise<number> {
  return Number((await app.db.row`SELECT MAX(sort) AS n FROM task WHERE usr_id = ${usrId} AND parent_id = ${parent_id}`)?.n ?? 0) + 1;
}

/** Whether task `id` is `ancestor` or lies below it. */
async function below(app: App, id: number, ancestor: number): Promise<boolean> {
  for (; id; id = Number((await app.db.row`SELECT parent_id FROM task WHERE id = ${id}`)?.parent_id ?? 0)) if (id === ancestor) return true;
  return false;
}

/** Whether task `id` belongs to `usrId`; 0, the top, is everyone's. */
async function own(app: App, usrId: number, id: number): Promise<boolean> {
  return !id || Number((await app.db.row`SELECT usr_id FROM task WHERE id = ${id}`)?.usr_id) === usrId;
}
