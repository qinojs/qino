import { Access, ApiError, Output, s, StandardSchema } from "@qino/qino";

import { above, access, add, asks, claim, depend, dependencies, EDIT, find, forget, get, grant, grants, open, people, purge, recent, remove, restore, set } from "./mod.ts";
import { dropGuest, guest, host, link, links, PATH, unlink } from "./links.ts";

import type { ApiTree, App, Ctx, DbEvents, Params } from "@qino/qino";
import type { Jobs } from "@qino/qino/cron";
import type { Ask, Task } from "./mod.ts";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };
export { calendar } from "./calendar.ts";

export const cron = { purge: { every: "day", at: { hour: 4 }, jitter: 3600, run: purge } } satisfies Jobs;

const start = s.optional(s.string()).describe("Do not start before this date, e.g. 2026-12-24; empty for any time");
const due = s.optional(s.string()).describe("Due date, e.g. 2026-12-24, or a timestamp; empty for none");
const parent_id = s.optional(s.number()).describe("Id of the parent task; 0 for the top level");
const description = s.optional(s.string()).describe("Details, as HTML");
const ask = s.optional(s.record()).describe(`Makes the task a question: a JSON Schema of the answer, a text. {} for any text, {"examples": ["In autumn", "Now"]} to suggest answers, {"enum": ["Yes", "No"]} to allow only these. Put the one you recommend first. {"enum": []} makes it an ordinary task again`);
const repeat = s.optional(s.string()).describe("Makes the task repeat: an RRULE (RFC 5545), e.g. FREQ=WEEKLY;BYDAY=MO; empty for no repeat");
const priority = s.optional(s.number()).describe("0 to 100: 33 is low, 67 medium, 100 high; 0 is not set");
const estimate = s.optional(s.number()).describe("Estimated work in minutes; 0 is not estimated");
/** A user by id, or "me". */
const user = new StandardSchema<number | "me">("any", (v) => v === "me" ? { value: v }
  : /^\d+$/.test(String(v)) ? { value: Number(v) } : { issues: [{ message: 'expected a user id or "me"', path: [] }] });
const usr_id = s.optional(user).describe(`The responsible user: their id, who must have access to the task, "me" for yourself, 0 for no one`);
/** The id of a given `user`. */
const idOf = (ctx: Ctx, usr: unknown) => usr === undefined ? undefined : usr === "me" ? ctx.userId : Number(usr);
/** How many tasks a list has at most, unless asked for, and if. */
const PAGE = 50, MAX = 200;
/** A task as told: what it asks as the schema it is, null for no question. */
const told = <T extends Task>(task: T) => ({ ...task, ask: asks(task) });
/** A task as a line of a list: without the description, and what is not set left out. */
const line = ({ description, id, parent_id, usr_id, title, ...more }: Task) => ({
  id, parent_id, usr_id, title,
  ...Object.fromEntries(Object.entries({ ...more, ask: asks(more as Task), noted: description ? 1 : 0 }).filter(([, v]) => v && v !== "0")),
});
/** The given ones of `fields`. */
const given = (fields: Params) => Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
const ENC = new TextEncoder();
/** How often an idle stream gives a sign of life, in ms: Bun closes a connection idle for 10 s. */
const KEEPALIVE = 8000;
/** Only by hand: a link gives access away, so neither a guest nor an agent makes one. */
const byHand = (ctx: Ctx) => Access.USER(ctx) && !ctx.statelessAuth;
const notFound = () => new ApiError(404, "Not found");
/** Why a change of `task`, or one below it (0: at the top), was refused: it isn't there for them, or a value isn't valid. */
const refused = async (ctx: Ctx, task: number) => await access(ctx.app, ctx.userId, task) < EDIT ? notFound()
  : new ApiError(400, `Not valid: dates as 2026-12-24, "repeat" an RRULE, "priority" 0 to 100, "estimate" whole minutes, "usr_id" someone with access, "parent_id" a task you can edit and not one below this, the choices of "ask" texts, "answer" only for a question and one of its "enum" if it has that`);

export const api: ApiTree = {
  tasks: {
    get: {
      description: `List open tasks you can see, at every level, the most urgent first. Returns "tasks", at most "max" of them, and "total", how many match. What to do next: usr_id "me" with ready true. What is free to claim: usr_id 0 with ready true. For an overview, start with parent_id 0 and go down. A field that is not set is left out. "open" counts the open tasks below, "parent_title" names the task above, "blocked": 1 means it waits for another open task, "noted": 1 means it has a description: get the task to read it. "ask" is there if it is a question`,
      query: s.object({
        usr_id: s.optional(user).describe(`Only tasks this user is responsible for: an id, "me" for yourself, 0 for no one`),
        ready: s.optional(s.boolean()).describe("true lists only tasks that can be done now: not blocked, not to start later, with no open tasks below"),
        parent_id: s.optional(s.number()).describe("Only the direct subtasks of this task; 0 for the top level"),
        below: s.optional(s.number()).describe("Only the tasks below this one, at any depth"),
        search: s.optional(s.string()).describe("Only tasks that contain all these words in their title, description or answer"),
        done: s.optional(s.boolean()).describe("true lists the done tasks instead, the last one done first"),
        max: s.optional(s.number()).describe(`At most this many tasks, up to ${MAX}; default ${PAGE}`),
        offset: s.optional(s.number()).describe("Skip this many, to read on"),
      }),
      access: Access.USER,
      execute: async ({ usr_id, ready, parent_id, below, search, done, max, offset }: Params, ctx: Ctx) => {
        if (ready && done) throw new ApiError(400, "ready: only for open tasks, not with done");
        const { total, tasks } = await find(ctx.app, ctx.userId, {
          ...given({ ready, parent_id, below, search, done }), usr_id: idOf(ctx, usr_id),
          max: Math.min(Math.max(Math.trunc(Number(max ?? PAGE)), 1), MAX), offset: Math.max(Math.trunc(Number(offset ?? 0)), 0),
        });
        return { total, tasks: tasks.map(line) };
      },
    },
    post: {
      description: `Add a task. You are responsible for it unless you set "usr_id", so you need not claim it. Add the steps of a task as its subtasks. To ask someone a question, add it as a subtask with "ask" and set "usr_id" to that person, then make each task that needs the answer depend on it: once it is done, reading those tells the answer`,
      access: Access.USER,
      input: s.object({ title: s.string(), description, ask, start, due, parent_id, repeat, priority, estimate, usr_id }),
      execute: async ({ title, description, ask, start, due, parent_id, repeat, priority, estimate, usr_id }: Params, ctx: Ctx) => {
        const { app, userId } = ctx, to = idOf(ctx, usr_id) ?? userId, parent = Number(parent_id ?? 0);
        // at the top only its maker sees it yet
        if (to !== userId && (!parent || to && await access(app, to, parent) < EDIT)) throw new ApiError(400, "usr_id: set another user, or 0, only for a subtask, and only a user with access to its parent");
        const id = await add(app, userId, { ...given({ description, ask, start, due, repeat, priority, estimate }), title: String(title), parent_id: parent, usr_id: usr_id === undefined ? await host(ctx) : userId });
        if (!id) throw await refused(ctx, parent);
        if (to !== userId) await set(app, userId, id, { usr_id: to }); // handed over, for who listens to that
        return { id };
      },
    },
    recent: {
      get: {
        description: `List the latest changes to the tasks you can see, newest first. Each entry is one field of one task: "usr_id" changed "field" from "old" to "new". Adding, finishing and deleting a task are listed too. For a description, "old" and "new" are only hashes`,
        query: s.object({ max: s.optional(s.number()).describe("Maximum number of changes, up to 100; default 20") }),
        access: Access.USER,
        execute: ({ max }: Params, ctx: Ctx) => recent(ctx.app, ctx.userId, Math.min(Math.max(Number(max) || 20, 1), 100)),
      },
    },
  },
  stream: {
    get: {
      description: "Server-sent events: an empty message each time a task you can see changes",
      access: (ctx: Ctx) => Access.USER(ctx) && (!ctx.statelessAuth || ctx.req.appPath === "api/task/stream"), // for the browser: as an agent's tool it would never end
      execute: ({}: Params, ctx: Ctx) => {
        const abort = new AbortController();
        throw new Output(new ReadableStream({
          start(out) {
            const send = (text: string) => abort.signal.aborted || out.enqueue(ENC.encode(text));
            const timer = setInterval(() => send(": ping\n\n"), KEEPALIVE);
            abort.signal.addEventListener("abort", () => clearInterval(timer));
            watch(ctx.app, ctx.userId, () => send("data: \n\n"), abort.signal);
            send(": hi\n\n");
          },
          cancel: () => abort.abort(),
        }), { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-store", "x-accel-buffering": "no" } });
      },
    },
  },
  task: {
    ":task": {
      paramSchema: s.number(),
      get: {
        description: `Get one task, open or done, with its description. "above" lists its parent tasks, from the top down. Their descriptions apply to this task too: before working on it, read every parent with "noted": 1 (it has a description, or an answer in its "dependencies") that you haven't read yet. "dependencies" lists the tasks that must be done before this one: where one is a question, its "answer" applies to this task. An empty title there means you have no access to that task. A question that is done with an empty "answer" was not decided: do not take it as a yes. "open" counts the open tasks below it. "done" is the time it was done, 0 while it is open`,
        access: Access.USER,
        execute: async ({ task }: Params, ctx: Ctx) => {
          const { app, userId } = ctx, id = Number(task);
          const [row, line, needed, counts] = await Promise.all([get(app, userId, id), above(app, userId, id), dependencies(app, userId, id), open(app, [id])]);
          if (!row) throw notFound();
          return { ...told(row), open: counts.get(id) ?? 0, above: line, dependencies: needed };
        },
      },
      patch: {
        description: `Change a task. Only the fields you send are changed. "done": true marks the task and all its subtasks done; a repeating task moves to its next date instead. "done": false reopens only this task. "parent_id" moves it below another task. To answer a question, send "answer" together with "done": true.`,
        access: Access.USER,
        input: s.object({
          title: s.optional(s.string()), description, ask, start, due, done: s.optional(s.boolean()), parent_id, repeat, priority, estimate, usr_id,
          answer: s.optional(s.string()).describe("The answer to the question, as plain text; only for a task with \"ask\""),
          prepend: s.optional(s.string()).describe("HTML to add at the top of the description, keeping the existing text, e.g. a report"),
        }),
        execute: async ({ task, title, description, prepend, ask, answer, start, due, done, parent_id, usr_id, repeat, priority, estimate }: Params, ctx: Ctx) => {
          const change = given({ title, description, prepend, ask: ask as Ask, answer, start, due, done, parent_id, usr_id: idOf(ctx, usr_id), repeat, priority, estimate });
          if (!await set(ctx.app, ctx.userId, Number(task), change)) throw await refused(ctx, Number(task));
          return { ok: true };
        },
      },
      delete: {
        description: "Delete a task and all its subtasks. They can be restored for 30 days",
        access: Access.USER,
        execute: async ({ task }: Params, ctx: Ctx) => {
          if (!await remove(ctx.app, ctx.userId, Number(task))) throw notFound();
          return { ok: true };
        },
      },
      restore: {
        post: {
          description: "Restore a deleted task, and the subtasks that were deleted with it",
          access: Access.USER,
          execute: async ({ task }: Params, ctx: Ctx) => {
            if (!await restore(ctx.app, ctx.userId, Number(task))) throw notFound();
            return { ok: true };
          },
        },
      },
      claim: {
        post: {
          description: `Make yourself responsible for an open task that no one is responsible for ("usr_id": 0). Do this before you work on it: if several try at once, only one succeeds. 409 means you cannot have it: someone else is responsible, it is done or blocked, or its start date is still to come`,
          access: Access.USER,
          execute: async ({ task }: Params, ctx: Ctx) => {
            if (!await get(ctx.app, ctx.userId, Number(task))) throw notFound();
            if (!await claim(ctx.app, ctx.userId, Number(task))) throw new ApiError(409, "Cannot be claimed: someone is responsible for it, it is done or blocked, or its start date is still to come");
            return { ok: true };
          },
        },
      },
      dependencies: {
        ":dependency": {
          paramSchema: s.number(),
          put: {
            description: "Make the task wait for another task, e.g. a question someone must answer first: it is blocked until that one is done. 409 means the two would wait for each other",
            access: Access.USER,
            execute: async ({ task, dependency: other }: Params, ctx: Ctx) => {
              for (const id of [task, other]) if (!await get(ctx.app, ctx.userId, Number(id))) throw notFound();
              if (!await depend(ctx.app, ctx.userId, Number(task), Number(other))) throw new ApiError(409, "The two would wait for each other: that task is a parent of this one, or already depends on it");
              return { ok: true };
            },
          },
          delete: {
            description: "Stop the task from waiting for that other task",
            access: Access.USER,
            execute: async ({ task, dependency: other }: Params, ctx: Ctx) => {
              if (!await depend(ctx.app, ctx.userId, Number(task), Number(other), false)) throw notFound();
              return { ok: true };
            },
          },
        },
      },
      people: {
        get: {
          description: "List the users with access to a task: any of them can be made responsible for it",
          access: Access.USER,
          execute: async ({ task }: Params, ctx: Ctx) => {
            const list = await people(ctx.app, ctx.userId, Number(task));
            if (!list) throw notFound();
            return list;
          },
        },
      },
      links: {
        get: {
          description: "List the links to a task. Whoever has a link can edit the task and its subtasks without signing in",
          access: byHand,
          execute: async ({ task }: Params, ctx: Ctx) => {
            const list = await links(ctx.app, ctx.userId, Number(task));
            if (!list) throw notFound();
            return list;
          },
        },
        post: {
          description: "Create a link to a task. Whoever has it can edit the task and its subtasks without signing in. The url is returned only this once",
          access: byHand,
          input: s.object({ name: s.string().describe("Name of the person the link is for, shown as the user") }),
          execute: async ({ task, name }: Params, ctx: Ctx) => {
            const made = await link(ctx.app, ctx.userId, Number(task), String(name));
            if (!made) throw notFound();
            return { id: made.id, url: `${ctx.req.url.origin}${ctx.req.appUrl}${PATH}?token=${made.token}` };
          },
        },
        ":link": {
          paramSchema: s.number(),
          delete: {
            description: "Delete a link: it stops working at once",
            access: byHand,
            execute: async ({ link }: Params, ctx: Ctx) => {
              if (!await unlink(ctx.app, ctx.userId, Number(link))) throw notFound();
              return { ok: true };
            },
          },
        },
      },
      access: {
        get: {
          description: "List the groups a task is shared with. Access to a task includes its subtasks. Groups that have access through a parent task are not listed",
          access: Access.USER,
          execute: async ({ task }: Params, ctx: Ctx) => {
            const list = await grants(ctx.app, ctx.userId, Number(task));
            if (!list) throw notFound();
            return list;
          },
        },
        ":grp": {
          paramSchema: s.number(),
          put: {
            description: "Share a task and its subtasks with a group you belong to",
            access: Access.USER,
            input: s.object({ access: s.number().describe("2 to let the group edit, 0 to stop sharing") }),
            execute: async ({ task, grp, access }: Params, ctx: Ctx) => {
              if (!await grant(ctx.app, ctx.userId, Number(task), Number(grp), Number(access))) throw notFound();
              return { ok: true };
            },
          },
        },
      },
    },
  },
};

/** Call `fn` as the tasks `usrId` sees change, or who they are shared with. Who writes doesn't wait for it. */
function watch(app: App, usrId: number, fn: () => void, signal: AbortSignal) {
  const changed = ({ table, id, data }: DbEvents["table:update-after"]) => {
    const taskId = table.name === "task" ? id : table.name === "task_access" || table.name === "task_dependency" ? data.task_id : 0;
    if (taskId) access(app, usrId, Number(taskId), true).then((level) => { level >= EDIT && fn(); }).catch((e) => console.error("[task]", e));
  };
  app.db.on("table:insert-after", changed, { signal });
  app.db.on("table:update-after", changed, { signal });
  // what is gone no longer tells who saw it
  app.db.on("table:delete-after", ({ table }) => { if (["task", "task_access", "task_dependency"].includes(table.name)) fn(); }, { signal });
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.db.on("table:delete-after", ({ table, data }) => table.name === "usr" ? forget(app, Number(data.id)) : undefined, { signal });
  app.on("authenticate", ({ ctx }) => guest(ctx), { signal });
  app.db.on("table:delete-after", ({ table, data }) => table.name === "task_link" ? dropGuest(app, Number(data.usr_id)) : undefined, { signal });
}
