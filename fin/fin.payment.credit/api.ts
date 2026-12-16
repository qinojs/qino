import { Access, s } from "@qino/qino";

import { add, credit } from "./mod.ts";

import type { ApiTree, Ctx, Params } from "@qino/qino";

/** Credit is a superuser's here; a user sees their own on a page (`cms.cont.fin.my.credit`). */
export const api: ApiTree = {
  get: {
    description: "A user's credit: the balance per currency, and what moved, newest first",
    access: Access.SUPERUSER,
    query: s.object({ usrId: s.number() }),
    execute: ({ usrId }: Params, ctx: Ctx) => credit(ctx.app, Number(usrId)),
  },
  post: {
    description: "Add to a user's credit, or take from it with a negative amount; never below zero",
    access: Access.SUPERUSER,
    input: s.object({
      usrId: s.number(),
      amount: s.number().describe("Minor units"),
      currency: s.string().describe("ISO 4217"),
      text: s.optional(s.string().describe("Why, as the user reads it")),
      ref: s.optional(s.string()),
    }),
    execute: ({ usrId, ...values }: Params, ctx: Ctx) =>
      add(ctx.app, Number(usrId), values as Parameters<typeof add>[2]),
  },
};
