import { sql, sqlSearch, unixTime } from "@qino/qino";

import { KEPT, log, logged, WITHIN } from "./log.ts";
import { next, remaining, valid } from "./repeat.ts";

import type { App } from "@qino/qino";
import type { Entry } from "./log.ts";

export type { Entry } from "./log.ts";
export type { Link } from "./links.ts";
export { GROUP, link, linkedTask, links, PATH, unlink } from "./links.ts";
export { next, valid } from "./repeat.ts";

export type Task = { id: number; parent_id: number; usr_id: number; title: string; description: string; ask: string; answer: string; start: string; due: string; repeat: string; priority: number; estimate: number; done: number; created: number; created_by: number; changed: number; changed_by: number; deleted: number;
  /** 1 if it depends on one still open; only `tasks()` tells. */ blocked?: number };
/**
 * What a caller may change. `start` is a date, the task rests until then. `done` true stamps the time, on the open tasks below it too, false opens only it again;
 * `parent_id` moves it; `usr_id` hands it to who is responsible, someone who may edit it already, or 0 to no one;
 * `repeat` is an RRULE: done then moves its due, or its start without one, to the next time instead, the tasks below it untouched; empty for none.
 * `ask` makes it a question, `answer` is plain text, only for one, and one of its `enum` if it has that.
 * `description` is HTML as the editor wrote it, stored as it is: sanitize it to show it; `prepend` is put above the one there. `priority` 0 to `HIGH`, `estimate` minutes.
 */
export type Change = { title?: string; description?: string; prepend?: string; ask?: Ask; answer?: string; start?: string; due?: string; repeat?: string; priority?: number; estimate?: number; done?: boolean; parent_id?: number; usr_id?: number };
/** What answers a question, as a JSON Schema: `examples` are suggestions, `enum` the only ones to choose from, the recommended first; neither for any text. An empty `enum` leaves nothing to answer: no question any more. */
export type Ask = { examples?: string[]; enum?: string[]; [keyword: string]: unknown };
/** A change as `recent()` tells it, with the task as it is now. */
export type Recent = Entry & Pick<Task, "title" | "deleted"> & { noted: number };
/** A task above another one, `noted` if it has a description, or depends on a question answered. */
export type Above = Pick<Task, "id" | "title"> & { noted: number };
/** A task another one depends on, with the answer if it is a question; neither that nor a title if the user may not see it. */
export type Dependency = Pick<Task, "id" | "title" | "answer" | "done">;
/** A group's access to a task and the tasks below it. */
export type Grant = { grp_id: number; access: number };
/** A user, by the name to show. */
export type Person = { id: number; name: string };

/** The access level to edit a task, the only one so far; the number leaves room for others. */
export const EDIT = 2;
/** The highest priority; 0 is none. In between, any; shown in three levels, see `level()`. */
export const HIGH = 100;
/** A priority in the levels it shows as: 0 none, 1 low, 2 medium, 3 high. */
export const level = (priority: number): number => Math.round(priority * 3 / HIGH);
/** An estimate in minutes as a duration to format (`Intl.DurationFormat`): hours and minutes. */
export const duration = (minutes: number): { hours: number; minutes: number } => ({ hours: Math.floor(minutes / 60), minutes: minutes % 60 });
/** Whether a task rests: its start is yet to come, by the server's day, as the calendar. */
export const rests = ({ start }: Pick<Task, "start">): boolean => !!start && start > today();
/** What a task asks, null if it is no question. */
export const asks = ({ ask }: Pick<Task, "ask">): Ask | null => ask ? JSON.parse(ask) : null;
/** For how long a task counts as just done, in seconds: lists show it that long, for all to see it is done. */
export const JUST = 6;
/** For how long a deleted task can be restored, in seconds. */
export const KEEP = 30 * 86400;
const today = () => Temporal.Now.plainDateISO().toString();
/** How much a due taken from a task above counts in `urgency()`: less than one of its own. */
const INHERITED = .8;

/**
 * How urgent a task is, to order by: its due nearing on a log scale (today 3.9, in a week 1.5) and growing while
 * overdue, its being new (4, halving every 4 hours), a quick one a little (15 min 1.2, an hour 0.5), and its priority:
 * 3, weighed by each priority from it up (none halves it). Without a due its start counts, else the due of the nearest task above,
 * counting `INHERITED`. Tasks above are looked up in `byId`.
 * Only what SQL has too (log2, pow, days between): it may move into a query.
 */
export function urgency(task: Task, byId: Map<number, Task> = new Map()): number {
  let due = task.due || task.start, dueOwn = 1, priority = 3;
  for (let t: Task | undefined = task; t; t = byId.get(t.parent_id)) {
    priority *= (t.priority + HIGH) / (2 * HIGH);
    if (!due && t.due) [due, dueOwn] = [t.due, INHERITED];
  }
  const days = due ? Temporal.Now.plainDateISO().until(due.slice(0, 10)).days : Infinity;
  const near = days >= 0 ? Math.log2(1 + 14 / (days + 1)) : Math.log2(15) + Math.log2(1 - days);
  const quick = task.estimate > 0 ? Math.log2(1 + 60 / task.estimate) / 2 : 0;
  return near * dueOwn + 4 * 2 ** ((Number(task.created) - unixTime()) / 4 / 3600) + quick + priority;
}

/**
 * The tasks `usrId` sees, open ones by default: the due first, then the oldest. `due` keeps those due on these
 * dates, or without a due starting then, the end exclusive; `just` adds those done in the last `JUST` seconds. To look for some, `find()`.
 */
export const tasks = async (app: App, usrId: number, { done = false, just = false, due }: { done?: boolean; just?: boolean; due?: { start: string; end: string } } = {}): Promise<Task[]> =>
  !usrId ? [] : app.db.query<Task>`${seen(usrId)}
    SELECT task.*, CASE WHEN ${BLOCKED} THEN 1 ELSE 0 END AS blocked FROM task WHERE id IN (SELECT id FROM seen) AND deleted = 0 AND ${done ? sql`done > 0` : just ? sql`(done = 0 OR done > ${unixTime() - JUST})` : sql`done = 0`}
      ${due ? sql`AND CASE WHEN due = '' THEN start ELSE due END >= ${due.start} AND CASE WHEN due = '' THEN start ELSE due END < ${due.end}` : sql``}
    ORDER BY due = '', due, id`;

/** Whether a task can be done now: not blocked, nor to start later, with nothing open below it (then those are): `parents` has the ids of the tasks with one. */
export const ready = (task: Task, parents: Set<number>): boolean => !task.blocked && !rests(task) && !parents.has(task.id);

/** How many open tasks stand below each of `ids`, at any depth; those with none are left out. */
export async function open(app: App, ids: number[]): Promise<Map<number, number>> {
  const rows = ids.length ? await app.db.query<{ id: number; n: number }>`WITH RECURSIVE sub(above, id, done, deleted) AS (
      SELECT parent_id, id, done, deleted FROM task WHERE ${sql.in("parent_id", ids)}
      UNION ALL SELECT sub.above, task.id, task.done, task.deleted FROM task JOIN sub ON task.parent_id = sub.id
    ) SELECT above AS id, COUNT(*) AS n FROM sub WHERE done = 0 AND deleted = 0 GROUP BY above` : [];
  return new Map(rows.map(({ id, n }) => [Number(id), Number(n)]));
}

/**
 * Some of the tasks `usrId` sees, `max` from `offset` on, and how many there are in all (`total`): the open ones, the most urgent
 * first (`urgency()`), or with `done` those, the last one first. `parent_id` keeps those right below that task, `below` those at any
 * depth; `usr_id` those this user is responsible for (0: no one), `ready` those to be done now, `search` those with all its
 * words in the title, description or answer.
 */
export async function find(app: App, usrId: number, { done = false, ready: now = false, parent_id, below, usr_id, search = "", max = 50, offset = 0 }:
  { done?: boolean; ready?: boolean; parent_id?: number; below?: number; usr_id?: number; search?: string; max?: number; offset?: number } = {}): Promise<{ total: number; tasks: (Task & { parent_title: string; open: number })[] }> {
  if (!usrId) return { total: 0, tasks: [] };
  // all of them, only what it takes to order: how urgent one is depends on those above it
  const all = await app.db.query<Task & { hit: number }>`${seen(usrId)}${below ? sql`, sub(id) AS (SELECT id FROM task WHERE parent_id = ${below}
      UNION ALL SELECT task.id FROM task JOIN sub ON task.parent_id = sub.id)` : sql``}
    SELECT id, parent_id, due, start, priority, estimate, created, done, CASE WHEN ${BLOCKED} THEN 1 ELSE 0 END AS blocked,
      CASE WHEN ${below ? sql`id IN (SELECT id FROM sub)` : sql`1 = 1`}
        AND ${parent_id !== undefined ? sql`parent_id = ${parent_id}` : sql`1 = 1`}
        AND ${usr_id !== undefined ? sql`usr_id = ${usr_id}` : sql`1 = 1`}
        AND ${sqlSearch(search, ["title", "description", "answer"]).where} THEN 1 ELSE 0 END AS hit
    FROM task WHERE id IN (SELECT id FROM seen) AND deleted = 0 AND ${done ? sql`done > 0` : sql`done = 0`}`;
  const byId = new Map(all.map((task) => [task.id, task])), parents = new Set(all.map((task) => task.parent_id));
  // as new as the hour it was added in: the steps of a task, added one after the other, stay in their order
  const rank = (task: Task) => done ? Number(task.done) : Math.round(urgency({ ...task, created: task.created - task.created % 3600 }, byId) * 100);
  const hits = all.filter((task) => Number(task.hit) && (!now || ready(task, parents))).map((task) => [rank(task), task] as const)
    .sort(([a, x], [b, y]) => b - a || x.id - y.id);
  const ids = hits.slice(offset, offset + max).map(([, task]) => task.id);
  if (!ids.length) return { total: hits.length, tasks: [] };
  const [rows, counts] = await Promise.all([
    app.db.query<Task & { parent_title: string }>`${seen(usrId)} SELECT task.*, COALESCE((SELECT up.title FROM task up WHERE up.id = task.parent_id AND up.id IN (SELECT id FROM seen)), '') AS parent_title
      FROM task WHERE ${sql.in("id", ids)}`,
    open(app, ids),
  ]);
  const full = new Map(rows.map((row) => [row.id, row]));
  return { total: hits.length, tasks: ids.flatMap((id) => full.get(id) ?? []).map((task) => ({ ...task, blocked: byId.get(task.id)!.blocked, open: counts.get(task.id) ?? 0 })) };
}

/**
 * What last changed about the tasks `usrId` sees, by anyone, the latest first: each field on its own, `noted` if the
 * task has a description. Of tasks done or deleted along with the one above them, only that one.
 */
export async function recent(app: App, usrId: number, max = 20): Promise<Recent[]> {
  if (!usrId) return [];
  await logged(app);
  return app.db.query<Recent>`${seen(usrId)}
    SELECT task_log.*, task.title, task.deleted, CASE WHEN task.description <> '' THEN 1 ELSE 0 END AS noted
    FROM task_log JOIN task ON task.id = task_log.task_id WHERE task.id IN (SELECT id FROM seen)
    ORDER BY task_log.time DESC, task_log.id DESC LIMIT ${Math.trunc(max)}`;
}

/**
 * A due as stored: a timestamp in a time zone gets its offset, `2026-12-24T09:00[Europe/Zurich]` →
 * `2026-12-24T09:00+01:00[Europe/Zurich]`, so the wall time is all a form has to send. Undefined if unreadable.
 */
function stored(due: string): string | undefined {
  try {
    if (due.includes("[")) return Temporal.ZonedDateTime.from(due).toString({ smallestUnit: "minute" });
    if (!due) return due;
    Temporal.PlainDateTime.from(due.replace(/z$/i, "")); // throws for a day there is not
    return due;
  } catch {
    return;
  }
}

/** A start as stored: a date; undefined if unreadable. */
function day(start: string): string | undefined {
  try {
    return start && Temporal.PlainDate.from(start).toString();
  } catch {
    return;
  }
}

/** Whether `ask` is one to answer: its choices, if any, are texts. */
const askable = ({ examples = [], enum: only = [] }: Ask) => [examples, only].every((list) => Array.isArray(list) && list.every((one) => one && typeof one === "string"));

/** A change with its question, start and due as stored; undefined for one unreadable, a rule the calendar can't repeat by, a priority beyond, or an estimate not in whole minutes. */
function checked<T extends Change>({ ask, ...change }: T): Omit<T, "ask"> & { ask?: string } | undefined {
  const { repeat, priority, estimate } = change;
  if (ask && !askable(ask)) return;
  if (priority !== undefined && !(Number.isInteger(priority) && priority >= 0 && priority <= HIGH)) return;
  if (estimate !== undefined && !(Number.isInteger(estimate) && estimate >= 0)) return;
  if (repeat && !valid(repeat)) return;
  const due = change.due === undefined ? undefined : stored(change.due), start = change.start === undefined ? undefined : day(change.start);
  if (due === undefined && change.due !== undefined || start === undefined && change.start !== undefined) return;
  return { ...change, ...(ask && { ask: ask.enum?.length === 0 ? "" : JSON.stringify(ask) }), ...(due !== undefined && { due }), ...(start !== undefined && { start }) };
}

/** A new task, `usrId` responsible for it, or `usr_id` if they may edit the parent. Resolves with its id; undefined if they may not edit the parent, or for a field `set()` refuses. */
export async function add(app: App, usrId: number, { usr_id = usrId, parent_id = 0, ...change }: Omit<Change, "done" | "prepend" | "answer"> & { title: string }): Promise<number | undefined> {
  const fields = checked(change);
  if (!fields || await access(app, usrId, parent_id) < EDIT) return;
  const { title, description = "", ask = "", start = "", due = "", repeat = "", priority = 0, estimate = 0 } = fields;
  const now = unixTime(), to = usr_id === usrId || await access(app, usr_id, parent_id) >= EDIT ? usr_id : usrId;
  const id = Number(await app.db.table("task").insert({ usr_id: to, parent_id, title, description, ask, answer: "", start, due, repeat, priority, estimate, done: 0, created: now, created_by: usrId, changed: now, changed_by: usrId, deleted: 0 }));
  log(app, usrId, id, { added: ["", 1] });
  return id;
}

/**
 * Change a task, only the given fields. Resolves false if `usrId` may not edit it, or the new parent, or that lies
 * below it, if the one it is handed to may not edit it, for a start or due unreadable, a rule the calendar can't repeat by, a priority beyond, an estimate not in whole minutes, or an answer that isn't one.
 */
export async function set(app: App, usrId: number, id: number, { done, prepend, ...fields }: Change): Promise<boolean> {
  const was = await get(app, usrId, id), change = checked(fields);
  if (!was || !change) return false;
  const ask = asks({ ask: change.ask ?? was.ask });
  if (change.answer && !(ask && (ask.enum?.includes(change.answer) ?? true))) return false;
  if (!ask && was.answer) change.answer = "";
  if (prepend) change.description = prepend + (change.description ?? was.description ?? "");
  const { parent_id, usr_id, repeat } = change;
  if (parent_id !== undefined && (await access(app, usrId, parent_id) < EDIT || await below(app, parent_id, id))) return false;
  if (usr_id && usr_id !== usrId && await access(app, usr_id, id) < EDIT) return false;
  const now = unixTime(), by = { changed: now, changed_by: usrId };
  if (done) {
    // a repeating task comes back at its next time; once its rule ends, it is done
    const rule = repeat ?? was.repeat ?? "", start = change.start ?? was.start, due = change.due ?? was.due ?? "", from = due || start;
    let to;
    try {
      to = rule && next(from, rule);
    } catch {
      return false;
    }
    if (to) {
      log(app, usrId, id, { ...(change.answer && { answer: [was.answer, change.answer] }), done: ["", to] }); // done, and up again then
      await app.db.exec`DELETE FROM task_dependency WHERE depends_on_id = ${id}`; // what waited for this time can go on
      return !!await app.db.table("task").update({ id, ...change, ...moved(start, due, to), repeat: remaining(from, rule, to), done: 0, ...by });
    }
  }
  await app.db.table("task").update({ id, ...change, ...(done !== undefined && { done: done ? now : 0 }), ...by });
  // what its maker fills in right after is still part of adding it, but for an answer
  const making = was.created_by === usrId && was.created > now - WITHIN;
  const noted = Object.fromEntries(Object.entries(change).filter(([field, to]) => to !== undefined && (!making || field === "answer"))
    .map(([field, to]) => [field, [was[field as keyof Task], to]]));
  log(app, usrId, id, { ...noted, ...(done !== undefined && { done: [was.done && 1, done && 1] }) });
  if (done) {
    const ids = await under(app, id);
    if (ids.length) await app.db.exec`UPDATE task SET done = ${now}, changed = ${now}, changed_by = ${usrId} WHERE done = 0 AND deleted = 0 AND ${sql.in("id", ids)}`;
  }
  return true;
}

/** The start and due of a repeating task come up again at `to`: with both, the start as many days before its due as it was. */
function moved(start: string, due: string, to: string): Pick<Change, "start" | "due"> {
  if (!start) return { due: to };
  if (!due) return { start: to };
  const days = Temporal.PlainDate.from(due.slice(0, 10)).until(to.slice(0, 10)).days;
  return { start: Temporal.PlainDate.from(start).add({ days }).toString(), due: to };
}

/**
 * Take an open task no one is responsible for: of several asking at once, one gets it. Resolves false if it isn't
 * free, rests, is blocked, or `usrId` may not edit it.
 */
export async function claim(app: App, usrId: number, id: number): Promise<boolean> {
  if (!id || await access(app, usrId, id) < EDIT || await app.db.one`SELECT 1 FROM task WHERE id = ${id} AND ${BLOCKED}`) return false;
  const { affectedRows } = await app.db.exec`UPDATE task SET usr_id = ${usrId} WHERE id = ${id} AND usr_id = 0 AND done = 0 AND start <= ${today()}`;
  if (!affectedRows) return false;
  log(app, usrId, id, { usr_id: [0, usrId] });
  return !!await app.db.table("task").update({ id, usr_id: usrId, changed: unixTime(), changed_by: usrId }); // again, for who listens to the table
}

/** The tasks a task depends on, open or done; undefined if `usrId` may not edit it. */
export async function dependencies(app: App, usrId: number, id: number): Promise<Dependency[] | undefined> {
  if (!id || await access(app, usrId, id) < EDIT) return;
  return app.db.query<Dependency>`${seen(usrId)} SELECT id, CASE WHEN id IN (SELECT id FROM seen) THEN title ELSE '' END AS title,
      CASE WHEN id IN (SELECT id FROM seen) THEN answer ELSE '' END AS answer, done
    FROM task JOIN task_dependency ON depends_on_id = id WHERE task_id = ${id} AND deleted = 0 ORDER BY id`;
}

/**
 * Let a task depend on another one, anywhere: it is blocked until that is done. `on` false takes it back. Resolves
 * false if `usrId` may not edit both, or it would be a circle: the other is above this one, or depends on it, directly or by way of others.
 */
export async function depend(app: App, usrId: number, id: number, otherId: number, on = true): Promise<boolean> {
  if (!id || !otherId || await access(app, usrId, id) < EDIT) return false;
  if (on && (await access(app, usrId, otherId) < EDIT || await leads(app, otherId, id))) return false;
  const table = app.db.table("task_dependency"), row = { task_id: id, depends_on_id: otherId };
  const all = () => app.db.col`SELECT depends_on_id FROM task_dependency WHERE task_id = ${id} ORDER BY depends_on_id`;
  const was = await all();
  if (was.map(Number).includes(otherId) === on) return true;
  await (on ? table.insert(row) : table.delete(row));
  log(app, usrId, id, { dependencies: [was.join(), (await all()).join()] });
  return true;
}

/** A task, open or done; undefined if `usrId` may not see it. */
export async function get(app: App, usrId: number, id: number): Promise<Task | undefined> {
  if (!id || !usrId) return;
  return app.db.row<Task>`${up(id)} SELECT * FROM task WHERE id = ${id} AND ${highest(usrId)} >= ${EDIT}`;
}

/** The tasks above a task, from the top down, as far as `usrId` sees them: what their descriptions say holds for it too. */
export async function above(app: App, usrId: number, id: number): Promise<Above[]> {
  if (!id || !usrId) return [];
  const rows = await app.db.query<Above & { parent_id: number; reached: number }>`${up(id)} SELECT id, parent_id, title, CASE WHEN description <> ''
        OR EXISTS (SELECT 1 FROM task_dependency JOIN task q ON q.id = depends_on_id WHERE task_id = task.id AND q.answer <> '' AND q.deleted = 0) THEN 1 ELSE 0 END AS noted,
      CASE WHEN usr_id = ${usrId} OR id IN (SELECT task_id FROM task_access WHERE grp_id IN (${groups(usrId)})) THEN 1 ELSE 0 END AS reached
    FROM task WHERE id IN (SELECT id FROM up)`;
  const byId = new Map(rows.map((row) => [Number(row.id), row])), line = [];
  for (let row = byId.get(id); row; row = byId.get(Number(row.parent_id))) line.unshift(row);
  const from = line.findIndex((row) => Number(row.reached)); // access reaches down from there
  return from < 0 ? [] : line.slice(from, -1).map(({ id, title, noted }) => ({ id, title, noted }));
}

/** Delete a task and the tasks below it: gone from every list, to `restore()` for `KEEP`. Resolves false if `usrId` may not edit it. */
export async function remove(app: App, usrId: number, id: number): Promise<boolean> {
  if (!id || await access(app, usrId, id) < EDIT) return false;
  const now = unixTime(), ids = await under(app, id);
  if (ids.length) await app.db.exec`UPDATE task SET deleted = ${now} WHERE deleted = 0 AND ${sql.in("id", ids)}`;
  await app.db.table("task").update({ id, deleted: now, changed: now, changed_by: usrId });
  log(app, usrId, id, { deleted: ["", 1] });
  return true;
}

/** Bring a deleted task back, with the tasks deleted along with it. Resolves false if `usrId` may not edit it, or the one above it is deleted too. */
export async function restore(app: App, usrId: number, id: number): Promise<boolean> {
  const row = await app.db.row`SELECT task.deleted, above.deleted AS above FROM task LEFT JOIN task above ON above.id = task.parent_id WHERE task.id = ${id}`;
  const at = Number(row?.deleted ?? 0);
  if (!at || Number(row!.above ?? 0) || await access(app, usrId, id, true) < EDIT) return false;
  const ids = await under(app, id);
  if (ids.length) await app.db.exec`UPDATE task SET deleted = 0 WHERE deleted = ${at} AND ${sql.in("id", ids)}`;
  await app.db.table("task").update({ id, deleted: 0, changed: unixTime(), changed_by: usrId });
  log(app, usrId, id, { deleted: [1, ""] });
  return true;
}

/** Delete for good what was deleted more than `KEEP` ago, and what the log no longer keeps. */
export async function purge(app: App): Promise<void> {
  await app.db.exec`DELETE FROM task_log WHERE time < ${unixTime() - KEPT}`;
  const ids = await app.db.col`SELECT id FROM task WHERE deleted > 0 AND deleted < ${unixTime() - KEEP}`;
  for (const id of ids) await app.db.table("task").delete(id);
}

/**
 * The access of `usrId` to a task: the highest on it or a task above it, EDIT where they are responsible, 0 for
 * none, or if it is deleted, unless `deleted` says it may be. Everyone may add at the top (0).
 */
export async function access(app: App, usrId: number, id: number, deleted = false): Promise<number> {
  if (!id) return EDIT;
  if (!usrId) return 0;
  return Number(await app.db.one`${up(id, deleted)} SELECT ${highest(usrId)}` ?? 0);
}

/** The groups given access to a task itself, not the inherited ones; undefined if `usrId` may not edit it. */
export async function grants(app: App, usrId: number, id: number): Promise<Grant[] | undefined> {
  if (!id || await access(app, usrId, id) < EDIT) return;
  return app.db.query<Grant>`SELECT grp_id, access FROM task_access WHERE task_id = ${id} ORDER BY grp_id`;
}

/**
 * Who may edit a task, and so be responsible for it: the members of the groups it is shared with, and who is
 * responsible for it or a task above it. Undefined if `usrId` may not edit it.
 */
export async function people(app: App, usrId: number, id: number): Promise<Person[] | undefined> {
  if (!id || await access(app, usrId, id) < EDIT) return;
  const rows = await app.db.query`${up(id)} SELECT id, username, given_name, family_name FROM usr WHERE id IN (
      SELECT usr_id FROM usr_grp WHERE grp_id IN (SELECT task_access.grp_id FROM task_access JOIN up ON task_access.task_id = up.id)
      UNION SELECT usr_id FROM up)`;
  return rows.map(person).sort((a, b) => a.name.localeCompare(b.name));
}

/** A `usr` row as a person: given and family name, else the username. */
export const person = (u: Record<string, unknown>): Person =>
  ({ id: Number(u.id), name: [u.given_name, u.family_name].filter(Boolean).join(" ") || String(u.username ?? "") });

/**
 * Give a group `usrId` is in access to a task and the tasks below it; 0 takes it back, from any group. Resolves
 * false if `usrId` may not edit it, for another level, or a group they aren't in.
 */
export async function grant(app: App, usrId: number, id: number, grpId: number, level: number): Promise<boolean> {
  if (!id || (level !== 0 && level !== EDIT) || await access(app, usrId, id) < EDIT) return false;
  if (level && !await app.db.one`SELECT 1 FROM usr_grp WHERE usr_id = ${usrId} AND grp_id = ${grpId}`) return false;
  const table = app.db.table("task_access");
  await (level > 0 ? table.ensure({ task_id: id, grp_id: grpId, access: level }) : table.delete({ task_id: id, grp_id: grpId }));
  return true;
}

/**
 * A deleted user's tasks: the ones only they saw go, with the tasks below them; the others stay, with no one
 * responsible. Tasks above what others see stay too, to keep the tree whole.
 */
export async function forget(app: App, usrId: number): Promise<void> {
  const ids = await app.db.col`WITH RECURSIVE
      seen(id) AS (SELECT task_id FROM task_access UNION SELECT id FROM task WHERE usr_id <> ${usrId} AND usr_id <> 0
        UNION SELECT task.id FROM task JOIN seen ON task.parent_id = seen.id),
      kept(id) AS (SELECT id FROM seen UNION SELECT task.parent_id FROM task JOIN kept ON task.id = kept.id WHERE task.parent_id <> 0)
    SELECT id FROM task WHERE usr_id = ${usrId} AND id NOT IN (SELECT id FROM kept)`;
  for (const id of ids) await app.db.table("task").delete(id);
  await app.db.exec`UPDATE task SET usr_id = 0 WHERE usr_id = ${usrId}`;
}

/** Whether task `id` is `ancestor` or lies below it. */
async function below(app: App, id: number, ancestor: number): Promise<boolean> {
  return !!id && !!await app.db.one`${up(id)} SELECT 1 FROM up WHERE id = ${ancestor}`;
}

/** Whether task `id` can only be done after `to`: that is the same, a task below, or one those depend on, and so on. */
async function leads(app: App, id: number, to: number): Promise<boolean> {
  return !!await app.db.one`WITH RECURSIVE
      steps(id, step) AS (SELECT task_id, depends_on_id FROM task_dependency UNION ALL SELECT parent_id, id FROM task WHERE done = 0 AND deleted = 0),
      reached(id) AS (SELECT id FROM task WHERE id = ${id} UNION SELECT steps.step FROM steps JOIN reached ON steps.id = reached.id)
    SELECT 1 FROM reached WHERE id = ${to}`;
}

/** The tasks below task `id`, at any depth, deleted ones too. */
const under = (app: App, id: number) => app.db.col`WITH RECURSIVE sub(id) AS (SELECT id FROM task WHERE parent_id = ${id}
  UNION ALL SELECT task.id FROM task JOIN sub ON task.parent_id = sub.id) SELECT id FROM sub`;

/** The tasks `usrId` sees, deleted ones too, as the CTE `seen`. */
const seen = (usrId: number) => sql`WITH RECURSIVE seen(id) AS (SELECT id FROM task WHERE usr_id = ${usrId}
  UNION SELECT task_id FROM task_access WHERE grp_id IN (${groups(usrId)})
  UNION SELECT task.id FROM task JOIN seen ON task.parent_id = seen.id)`;

/** Whether a row of `task` depends on one still open, as a condition; read once for all rows, not for each. */
const BLOCKED = sql`task.id IN (SELECT task_dependency.task_id FROM task_dependency JOIN task first ON first.id = task_dependency.depends_on_id
  WHERE first.done = 0 AND first.deleted = 0)`;

/** Task `id` and the tasks above it, as the CTE `up`; none for a deleted one, unless `deleted`. */
const up = (id: number, deleted = false) => sql`WITH RECURSIVE up(id, parent_id, usr_id) AS (SELECT id, parent_id, usr_id FROM task WHERE id = ${id} ${deleted ? sql`` : sql`AND deleted = 0`}
  UNION ALL SELECT task.id, task.parent_id, task.usr_id FROM task JOIN up ON task.id = up.parent_id)`;

/** The highest access of `usrId` to the tasks in `up`, as a subquery; null for none. */
const highest = (usrId: number) => sql`(SELECT MAX(a) FROM (SELECT ${sql.raw(String(EDIT))} AS a FROM up WHERE usr_id = ${usrId}
  UNION ALL SELECT task_access.access FROM task_access JOIN up ON task_access.task_id = up.id
    WHERE task_access.grp_id IN (${groups(usrId)})) x)`;

/** The groups of `usrId`, as a subquery. */
const groups = (usrId: number) => sql`SELECT grp_id FROM usr_grp WHERE usr_id = ${usrId}`;
