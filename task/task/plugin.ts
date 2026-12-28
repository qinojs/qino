import { Access, ApiError, Output, s } from "@qino/qino";

import { above, access, add, claim, depend, dependencies, EDIT, forget, get, grant, grants, people, purge, recent, remove, restore, set, tasks } from "./mod.ts";
import { dropGuest, guest, host, link, links, PATH, unlink } from "./links.ts";

import type { ApiTree, App, Ctx, DbEvents, Params } from "@qino/qino";
import type { Jobs } from "@qino/qino/cron";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };
export { calendar } from "./calendar.ts";

export const cron = { purge: { every: "day", at: { hour: 4 }, jitter: 3600, run: purge } } satisfies Jobs;

const start = s.optional(s.string()).describe("Not before: a date (2026-12-24), for what is to be done then and not earlier; empty for any time");
const due = s.optional(s.string()).describe("By when: a date (2026-12-24) or a timestamp; empty for none");
const parent_id = s.optional(s.number()).describe("The task it is part of; 0 for the top");
const description = s.optional(s.string()).describe("What there is to it, as HTML");
const repeat = s.optional(s.string()).describe("How it comes back, an RRULE (RFC 5545) such as FREQ=WEEKLY;BYDAY=MO; empty for once");
const priority = s.optional(s.number()).describe("How much it matters, 0 (not set) to 100: low 33, medium 67, high 100, or any in between");
const estimate = s.optional(s.number()).describe("How long it takes, in minutes; 0 not estimated");
const usr_id = s.optional(s.number()).describe("The user responsible for it, one who may edit it; 0 for no one");
/** The given ones of `fields`. */
const given = (fields: Params) => Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
const ENC = new TextEncoder();
/** How often an idle stream gives a sign of life, in ms: Bun closes a connection idle for 10 s. */
const KEEPALIVE = 8000;
/** Only by hand: a link gives access away, so neither a guest nor an agent makes one. */
const byHand = (ctx: Ctx) => Access.USER(ctx) && !ctx.statelessAuth;
const notFound = () => new ApiError(404, "Not found");

export const api: ApiTree = {
  tasks: {
    get: {
      description: `The open tasks the current user sees: their own, the ones shared with their groups, and the tasks below them; the due first. "blocked": 1 if it depends on one still open; one with a start yet to come rests until then. Descriptions are left out; "noted": 1 means the task has one, get the task to read it`,
      query: s.object({
        done: s.optional(s.boolean()).describe("The done ones instead"),
        parent_id: s.optional(s.number()).describe("Only those right below this task; 0 for the top"),
        search: s.optional(s.string()).describe("Only those with all these words in the title or description"),
      }),
      access: Access.USER,
      execute: async ({ done, parent_id, search }: Params, ctx: Ctx) =>
        (await tasks(ctx.app, ctx.userId, { done: done as boolean, parent_id: parent_id as number, search: search as string }))
          .map(({ description, ...task }) => ({ ...task, noted: description ? 1 : 0 })),
    },
    post: {
      description: "Add a task, the current user responsible for it unless usr_id tells another: no need to claim it. The steps of a task go below it. To ask someone something, add it as a task below and make them responsible: the answer is in its description once it is done",
      access: Access.USER,
      input: s.object({ title: s.string(), description, start, due, parent_id, repeat, priority, estimate, usr_id }),
      execute: async ({ title, description, start, due, parent_id, repeat, priority, estimate, usr_id }: Params, ctx: Ctx) => {
        const { app, userId } = ctx, to = usr_id === undefined ? userId : Number(usr_id), parent = Number(parent_id ?? 0);
        // at the top only its maker sees it yet
        if (to !== userId && (!parent || to && await access(app, to, parent) < EDIT)) throw new ApiError(400, "usr_id: only someone who may edit the task above, or 0 below one");
        const id = await add(app, userId, { ...given({ description, start, due, repeat, priority, estimate }), title: String(title), parent_id: parent, usr_id: usr_id === undefined ? await host(ctx) : userId });
        if (!id) throw notFound();
        if (to !== userId) await set(app, userId, id, { usr_id: to }); // handed over, for who listens to that
        return { id };
      },
    },
    recent: {
      get: {
        description: "What last changed about the tasks the current user sees, the latest first: of which task (task_id, title), when (time), by whom (usr_id), which field, from old to new; added, done and deleted too. Of a description only that it changed",
        query: s.object({ max: s.optional(s.number()).describe("At most this many changes, up to 100; 20 by default") }),
        access: Access.USER,
        execute: ({ max }: Params, ctx: Ctx) => recent(ctx.app, ctx.userId, Math.min(Math.max(Number(max) || 20, 1), 100)),
      },
    },
  },
  stream: {
    get: {
      description: "A sign each time a task the current user sees changes (SSE), without saying what",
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
        description: `A task, open or done. "above" lists its parent tasks, from the top down. Their descriptions apply to this task too: before working on it, read every parent with "noted": 1 (it has a description) that you haven't read yet`,
        access: Access.USER,
        execute: async ({ task }: Params, ctx: Ctx) => {
          const [row, line] = await Promise.all([get(ctx.app, ctx.userId, Number(task)), above(ctx.app, ctx.userId, Number(task))]);
          if (!row) throw notFound();
          return { ...row, above: line };
        },
      },
      patch: {
        description: "Change a task; only the given fields. done: true marks it done, or moves a repeating one's due, or start, to its next time; false opens it again; parent_id moves it",
        access: Access.USER,
        input: s.object({
          title: s.optional(s.string()), description, start, due, done: s.optional(s.boolean()), parent_id, repeat, priority, estimate, usr_id,
          prepend: s.optional(s.string()).describe("HTML to put above the description, what is there stays: for a report"),
        }),
        execute: async ({ task, title, description, prepend, start, due, done, parent_id, usr_id, repeat, priority, estimate }: Params, ctx: Ctx) => {
          const change = given({ title, description, prepend, start, due, done, parent_id, usr_id, repeat, priority, estimate });
          if (!await set(ctx.app, ctx.userId, Number(task), change)) throw notFound();
          return { ok: true };
        },
      },
      delete: {
        description: "Delete a task and the tasks below it; for 30 days it can be restored",
        access: Access.USER,
        execute: async ({ task }: Params, ctx: Ctx) => {
          if (!await remove(ctx.app, ctx.userId, Number(task))) throw notFound();
          return { ok: true };
        },
      },
      restore: {
        post: {
          description: "Bring a deleted task back, with the tasks deleted along with it",
          access: Access.USER,
          execute: async ({ task }: Params, ctx: Ctx) => {
            if (!await restore(ctx.app, ctx.userId, Number(task))) throw notFound();
            return { ok: true };
          },
        },
      },
      claim: {
        post: {
          description: "Take an open task no one is responsible for (usr_id 0), before working on it: of several asking at once, one gets it. 409 if it isn't free, its start is yet to come, or it is blocked by another task",
          access: Access.USER,
          execute: async ({ task }: Params, ctx: Ctx) => {
            if (!await get(ctx.app, ctx.userId, Number(task))) throw notFound();
            if (!await claim(ctx.app, ctx.userId, Number(task))) throw new ApiError(409, "Not free: done, someone is responsible for it, its start is yet to come, or blocked by another task");
            return { ok: true };
          },
        },
      },
      dependencies: {
        get: {
          description: "The tasks this one depends on, to be done first, open or done (done: when, 0 while open); one without a title the current user may not see",
          access: Access.USER,
          execute: async ({ task }: Params, ctx: Ctx) => {
            const list = await dependencies(ctx.app, ctx.userId, Number(task));
            if (!list) throw notFound();
            return list;
          },
        },
        ":dependency": {
          paramSchema: s.number(),
          put: {
            description: "Let the task depend on another one, anywhere: it is blocked until that is done, e.g. a question someone has to answer first. 409 if it would be a circle",
            access: Access.USER,
            execute: async ({ task, dependency: other }: Params, ctx: Ctx) => {
              for (const id of [task, other]) if (!await get(ctx.app, ctx.userId, Number(id))) throw notFound();
              if (!await depend(ctx.app, ctx.userId, Number(task), Number(other))) throw new ApiError(409, "A circle: that task is above this one, or depends on it itself");
              return { ok: true };
            },
          },
          delete: {
            description: "Let the task no longer depend on that one",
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
          description: "Who may edit a task, and so be responsible for it",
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
          description: "The links to a task itself: who has one may edit it and the tasks below it",
          access: byHand,
          execute: async ({ task }: Params, ctx: Ctx) => {
            const list = await links(ctx.app, ctx.userId, Number(task));
            if (!list) throw notFound();
            return list;
          },
        },
        post: {
          description: "Make a link to a task, for whoever has it to edit the task and the tasks below it. Its url is told only now",
          access: byHand,
          input: s.object({ name: s.string().describe("Who it is for: they show under this name") }),
          execute: async ({ task, name }: Params, ctx: Ctx) => {
            const made = await link(ctx.app, ctx.userId, Number(task), String(name));
            if (!made) throw notFound();
            return { id: made.id, url: `${ctx.req.url.origin}${ctx.req.appUrl}${PATH}?token=${made.token}` };
          },
        },
        ":link": {
          paramSchema: s.number(),
          delete: {
            description: "Take a link back: it leads nowhere from now on",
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
          description: "The groups given access to a task itself; it reaches the tasks below it too",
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
            description: "Give a group access to a task and the tasks below it: 2 to edit, 0 takes it back",
            access: Access.USER,
            input: s.object({ access: s.number() }),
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
