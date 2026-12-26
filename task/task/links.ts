import { createHash } from "node:crypto";
import { Output, randB64, unixTime } from "@qino/qino";

import { access, EDIT } from "./mod.ts";

import type { App, Ctx } from "@qino/qino";

/** Where a link leads, below the app; the token is in the query, where the request log masks it. */
export const PATH = "task/link";
/** The type of a link's group: not one to share with. */
export const GROUP = "task.link";
const PREFIX = "tl_";

/** A link to a task, by the name it was given; its id is that of its guest. */
export type Link = { id: number; name: string; created: number };

const hashOf = (token: string) => createHash("sha256").update(token).digest("hex"); // 256 random bits need no slow hash

/**
 * A new link to a task: who has it may edit the task and the tasks below it, no sign-in needed. They act as a guest
 * user named `name`, one per link. Resolves with the token, not to be had again; undefined if `usrId` may not edit the task.
 */
export async function link(app: App, usrId: number, id: number, name: string): Promise<{ id: number; token: string } | undefined> {
  if (!id || await access(app, usrId, id) < EDIT) return;
  const { db } = app, token = PREFIX + randB64(32);
  const guest = await db.transaction(async () => {
    const guest = Number(await db.table("usr").insert({ username: `${GROUP}-${randB64(9)}`, given_name: name, pw: "", active: true, superuser: false }));
    const grp = Number(await db.table("grp").insert({ type: GROUP, name, usr_id: guest }));
    await db.table("usr_grp").insert({ usr_id: guest, grp_id: grp });
    await db.table("task_access").insert({ task_id: id, grp_id: grp, access: EDIT });
    await db.table("task_link").insert({ usr_id: guest, task_id: id, hash: hashOf(token), created: unixTime() });
    return guest;
  });
  return { id: guest, token };
}

/** The links to a task itself; undefined if `usrId` may not edit it. */
export async function links(app: App, usrId: number, id: number): Promise<Link[] | undefined> {
  if (!id || await access(app, usrId, id) < EDIT) return;
  return app.db.query<Link>`SELECT usr.id, usr.given_name AS name, task_link.created
    FROM task_link JOIN usr ON usr.id = task_link.usr_id WHERE task_id = ${id} ORDER BY usr.id`;
}

/** Take a link back: it leads nowhere from now on. Resolves false if `usrId` may not edit its task. */
export async function unlink(app: App, usrId: number, id: number): Promise<boolean> {
  const task = Number(await app.db.one`SELECT task_id FROM task_link WHERE usr_id = ${id}` ?? 0);
  return !!task && await access(app, usrId, task) >= EDIT && await app.db.table("task_link").delete(id);
}

/** A link gone, by hand or with its task: its guest and their group go too. */
export async function dropGuest(app: App, usrId: number): Promise<void> {
  await app.db.table("grp").deleteWhere({ usr_id: usrId, type: GROUP });
  await app.db.table("usr").delete(usrId);
}

/** What a link reaches besides its page: the tasks, and what their list needs of core. Nothing else of the app knows the guest. */
const reaches = (path: string) => path.startsWith("api/task/") || path.startsWith("api/core/ctx-settings/") || path === "api/core/t";

/** Sign the guest of a link in, for this request only: no cookie, so whoever is signed in here stays so. */
export function guest(ctx: Ctx): Promise<void> | undefined {
  const { appPath, query } = ctx.req, page = appPath === PATH;
  if (!page && !reaches(appPath)) return;
  // an EventSource sends no headers
  const token = page || appPath === "api/task/stream" ? String(query.token ?? "") : /^Bearer\s+(\S+)$/i.exec(ctx.req.header("authorization") ?? "")?.[1] ?? "";
  if (!token.startsWith(PREFIX)) return;
  return ctx.app.db.one`SELECT task_link.usr_id FROM task_link JOIN usr ON usr.id = task_link.usr_id AND usr.active = ${true}
    JOIN task ON task.id = task_link.task_id AND task.deleted = 0 WHERE hash = ${hashOf(token)}`.then((usrId) => {
    if (usrId) return ctx.authenticate(Number(usrId), `task_link:${usrId}`);
    if (!page) throw new Output({ error: "This link is no longer valid" }, { status: 401 });
  });
}

/** The task the guest signed in came for; 0 for anyone else. */
export const linkedTask = async (ctx: Ctx): Promise<number> =>
  ctx.statelessAuth ? Number(await ctx.app.db.one`SELECT task_id FROM task_link WHERE usr_id = ${ctx.userId}` ?? 0) : 0;

/** Who gets what the guest signed in adds: the one responsible for the task they came for, else who made it; undefined for anyone else. */
export const host = async (ctx: Ctx): Promise<number | undefined> =>
  ctx.statelessAuth ? Number(await ctx.app.db.one`SELECT CASE WHEN task.usr_id IN (0, ${ctx.userId}) THEN task.created_by ELSE task.usr_id END
    FROM task_link JOIN task ON task.id = task_link.task_id WHERE task_link.usr_id = ${ctx.userId}` ?? 0) || undefined : undefined;
