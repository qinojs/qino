import { Access, App, s } from "@qino/qino";

import { webhook } from "./lib/webhook.ts";
import { linkUrl, userChats } from "./mod.ts";

import type { ApiTree, EventDecls, Ctx } from "@qino/qino";

export { messagingChannel } from "./mod.ts";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };

Object.assign(App.events, {
  "telegram:update": {
    description: "Telegram sent an update to the webhook.",
    data: s.object({ update: s.record().describe("Telegram's Update object.") }),
  },
} satisfies EventDecls);

export const settingsSchema = {
  properties: {
    botToken: { type: "string", description: "Bot token from @BotFather — without it the module cannot send or receive" },
    webhookSecret: { type: "string", description: "Secret Telegram echoes back on every update — generated on first use" },
  },
};

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.on("route", ({ ctx }) => ctx.req.appPath === "telegram/webhook" ? webhook(ctx) : undefined, { signal });
}

export const api: ApiTree = {

  link: {
    get: {
      description: "The chats linked to the signed-in user",
      access: Access.USER,
      execute: async (_: unknown, ctx: Ctx) => ({ chats: await userChats(ctx.app, ctx.userId) }),
    },

    post: {
      description: "Deep link that connects the signed-in user's Telegram",
      access: Access.USER,
      requireStepUp: true, // a linked chat receives sign-in codes
      execute: async (_: unknown, ctx: Ctx) => ({ url: await linkUrl(ctx.app, ctx.userId) }),
    },

    delete: {
      description: "Disconnect Telegram for the signed-in user",
      access: Access.USER,
      requireStepUp: true,
      execute: async (_: unknown, ctx: Ctx) => {
        await ctx.app.db.exec`DELETE FROM telegram_chat WHERE usr_id = ${ctx.userId}`;
        return { ok: true };
      },
    },
  },

};
