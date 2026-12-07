// deno-lint-ignore-file no-explicit-any
import { sql, unixTime } from "@qino/qino";

import type { App } from "@qino/qino";

export type Task = { id: number; parent_id: number; usr_id: number; title: string; due: string; done: number; sort: number; created: number };
/** What a caller may change; `done` true stamps the time, false opens it again. */
export type Change = { title?: string; due?: string; done?: boolean };

/** A user's tasks, open ones by default: the due first, then in their order. */
export const tasks = (app: App, usrId: number, { done = false } = {}): Promise<Task[]> =>
  app.db.query`SELECT * FROM task WHERE usr_id = ${usrId} AND ${done ? sql`done > 0` : sql`done = 0`}
    ORDER BY due = '', due, sort, id` as any;

/** A new task of `usrId`, last among its siblings. Resolves with its id; undefined if the parent isn't theirs. */
export async function add(app: App, usrId: number, { title, due = "", parent_id = 0 }: Change & { title: string; parent_id?: number }): Promise<number | undefined> {
  if (!await own(app, usrId, parent_id)) return;
  const sort = Number((await app.db.row`SELECT MAX(sort) AS n FROM task WHERE usr_id = ${usrId} AND parent_id = ${parent_id}`)?.n ?? 0) + 1;
  return Number(await app.db.table("task").insert({ usr_id: usrId, parent_id, title, due, done: 0, sort, created: unixTime() }));
}

/** Change a task of `usrId`, only the given fields. Resolves false if it isn't theirs. */
export async function set(app: App, usrId: number, id: number, { done, ...change }: Change): Promise<boolean> {
  if (!id || !await own(app, usrId, id)) return false;
  await app.db.table("task").update({ id, ...change, ...(done !== undefined && { done: done ? unixTime() : 0 }) });
  return true;
}

/** Delete a task of `usrId` and the tasks below it. Resolves false if it isn't theirs. */
export async function remove(app: App, usrId: number, id: number): Promise<boolean> {
  return !!id && await own(app, usrId, id) && await app.db.table("task").delete(id);
}

/** Whether task `id` belongs to `usrId`; 0, the top, is everyone's. */
async function own(app: App, usrId: number, id: number): Promise<boolean> {
  return !id || Number((await app.db.row`SELECT usr_id FROM task WHERE id = ${id}`)?.usr_id) === usrId;
}
