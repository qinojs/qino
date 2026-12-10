import { Access, ApiError, s } from "@qino/qino";

import { add, forget, get, grant, grants, people, remove, set, tasks } from "./mod.ts";

import type { ApiTree, App, Ctx, Params } from "@qino/qino";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };
export { calendar } from "./calendar.ts";

const due = s.optional(s.string()).describe("By when: a date (2026-12-24) or a timestamp; empty for none");
const parent_id = s.optional(s.number()).describe("The task it is part of; 0 for the top");
const notFound = () => new ApiError(404, "Not found");

export const api: ApiTree = {
  tasks: {
    get: {
      description: "The open tasks the current user sees: their own, the ones shared with their groups, and the tasks below them; the due first",
      query: s.object({
        done: s.optional(s.boolean()).describe("The done ones instead"),
        parent_id: s.optional(s.number()).describe("Only those right below this task; 0 for the top"),
      }),
      access: Access.USER,
      execute: ({ done, parent_id }: Params, ctx: Ctx) => tasks(ctx.app, ctx.userId, { done: done as boolean, parent_id: parent_id as number }),
    },
    post: {
      description: "Add a task, the current user responsible for it",
      access: Access.USER,
      input: s.object({ title: s.string(), due, parent_id }),
      execute: async ({ title, due, parent_id }: Params, ctx: Ctx) => {
        const id = await add(ctx.app, ctx.userId, { title: String(title), due: due as string, parent_id: parent_id as number });
        if (!id) throw notFound();
        return { id };
      },
    },
  },
  task: {
    ":task": {
      paramSchema: s.number(),
      get: {
        description: "A task, open or done",
        access: Access.USER,
        execute: async ({ task }: Params, ctx: Ctx) => {
          const row = await get(ctx.app, ctx.userId, Number(task));
          if (!row) throw notFound();
          return row;
        },
      },
      patch: {
        description: "Change a task; only the given fields. done: true marks it done, or moves a repeating one's due to its next time; false opens it again; parent_id moves it",
        access: Access.USER,
        input: s.object({
          title: s.optional(s.string()), due, done: s.optional(s.boolean()), parent_id,
          description: s.optional(s.string()).describe("What there is to it, as HTML"),
          repeat: s.optional(s.string()).describe("How it comes back, an RRULE (RFC 5545) such as FREQ=WEEKLY;BYDAY=MO; empty for once"),
          priority: s.optional(s.number()).describe("How much it matters, 0 (not set) to 100: low 33, medium 67, high 100, or any in between"),
          estimate: s.optional(s.number()).describe("How long it takes, in minutes; 0 not estimated"),
          usr_id: s.optional(s.number()).describe("The user responsible for it, one who may edit it; 0 for no one"),
        }),
        execute: async ({ task, title, description, due, done, parent_id, usr_id, repeat, priority, estimate }: Params, ctx: Ctx) => {
          const change = Object.fromEntries(Object.entries({ title, description, due, done, parent_id, usr_id, repeat, priority, estimate }).filter(([, v]) => v !== undefined));
          if (!await set(ctx.app, ctx.userId, Number(task), change)) throw notFound();
          return { ok: true };
        },
      },
      delete: {
        description: "Delete a task and the tasks below it",
        access: Access.USER,
        execute: async ({ task }: Params, ctx: Ctx) => {
          if (!await remove(ctx.app, ctx.userId, Number(task))) throw notFound();
          return { ok: true };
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

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.db.on("table:delete-after", ({ table, data }) => table.name === "usr" ? forget(app, Number(data.id)) : undefined, { signal });
}
