// deno-lint-ignore-file no-explicit-any
/** Core API endpoints. The api framework is in ./lib/api/mod.ts. */

import { $item } from "./deps.ts";
import { Access, AccessError, ApiError, ConflictError } from "./lib/api/mod.ts";
import { s } from "./lib/StandardSchema.ts";
import { attempt, loginNeeds, logout, pendingLogin, proofPassed, pwHash, pwVerify } from "./lib/auth/mod.ts";
import { itemReadDeep, unixTime } from "./lib/util.ts";

import type { ApiTree } from "./lib/api/mod.ts";
import type { Ctx } from "./lib/ctx/Ctx.ts";

const pathParam = s.array(s.string()).describe("Sub-path, e.g. [\"foo\", \"bar\"]");

// `core.t` is public. Our client never sends more than T_WARN per call, so more is suspicious.
// T_MAX stays below the lowest bind limit (sqlite < 3.32: 999 variables). Keep T_WARN in sync with
// MAX in core/pub/js/t.js.
const T_WARN = 400;
const T_MAX = 420;

function appSettingsRoot(ctx: Ctx, path?: string[]) {
  if (!ctx.user?.superuser) throw new AccessError();
  return ctx.app.settings[$item].sub(path ?? []);
}

function ctxSettingsRoot(ctx: Ctx, path?: string[]) {
  return ctx.settings[$item].sub(path ?? []);
}

/** The routes to read, set and delete the settings below `root`. */
const settingsRoutes = (what: string, access: typeof Access.USER, root: typeof appSettingsRoot): ApiTree => ({
  ":path*": {
    paramSchema: pathParam,
    get: {
      description: `Read ${what} at path`,
      access,
      query: s.object({ schema: s.optional(s.boolean()).describe("If true, return the JSON schema instead of the value") }),
      execute: ({ path, schema }: any, ctx: Ctx) => schema ? root(ctx, path).schema ?? {} : itemReadDeep(root(ctx, path)),
    },
    put: {
      description: `Set ${what} at path`,
      access,
      input: s.object({ value: s.any().describe("Value to set (any JSON type)") }),
      execute: async ({ path, value }: any, ctx: Ctx) => {
        await root(ctx, path).set(value);
        return { ok: true };
      },
    },
    delete: {
      description: `Delete ${what} at path`,
      access,
      execute: async ({ path }: any, ctx: Ctx) => {
        if (!path?.length) throw new ConflictError(`Cannot delete ${what} root`);
        await root(ctx, path).remove();
        return { ok: true };
      },
    },
  },
});

export const api: ApiTree = {

  t: {
    post: {
      description: "Look up texts in the current language, in a namespace (default: the global one) — as t`` on the server; unknown ones come back unchanged.",
      access: Access.PUBLIC,
      input: s.object({
        texts: s.array(s.string()).describe(`At most ${T_WARN}`),
        ns: s.optional(s.string()).describe("Namespace, e.g. cms; empty or unknown: the global one"),
      }),
      execute: ({ texts, ns }: any, ctx: Ctx) => {
        if (texts.length > T_WARN) ctx.app.fire("suspicious", { ctx, reason: "oversized translation batch" }).catch(() => {});
        if (texts.length > T_MAX) throw new ApiError(422, "too much to translate at once");
        return ctx.app.languages.lookup(texts, ns ?? "", ctx);
      },
    },
  },

  languages: {
    get: {
      description: "Available languages: all (first = default) and the one this request uses when a call omits `lang`",
      access: Access.PUBLIC,
      execute: (_: unknown, ctx: Ctx) => ({ all: ctx.app.languages.all, def: ctx.app.languages.def, current: ctx.lang }),
    },
  },

  password: {
    verify: {
      post: {
        description: "Prove the signed-in user is present by typing their password again (step-up)",
        access: Access.USER,
        input: s.object({ pw: s.string() }),
        execute: async ({ pw }: any, ctx: Ctx) => {
          if (!await attempt(ctx.app, ctx.userId, () => pwVerify(pw, ctx.user?.pw ?? ""))) {
            ctx.app.fire("suspicious", { ctx, weight: 2, reason: "password step-up failed" }).catch(() => {});
            throw new ApiError(422, "That password does not match");
          }
          await proofPassed(ctx.app, ctx.userId);
          await ctx.sess.data.core.via.password(unixTime()); // the retried request reads it
          return { ok: true };
        },
      },
    },
    put: {
      description: "Change the password of the logged-in user",
      access: Access.USER,
      requireStepUp: true,
      input: s.object({ pw: s.string().describe("New password (min 8 chars)") }),
      execute: async ({ pw }: any, ctx: Ctx) => {
        const usr = ctx.user;
        if (!usr) throw new AccessError();
        if (pw.length < 8) throw new ApiError(422, "The password is too short");
        await usr.$set({ pw: await pwHash(pw) });
        return { ok: true };
      },
    },
  },

  login: {
    missing: {
      get: {
        description: "The factors that would finish the login this session has under way",
        access: Access.PUBLIC, // nobody is signed in yet
        execute: async (_: unknown, ctx: Ctx) => {
          const open = pendingLogin(ctx);
          return { factors: open ? await loginNeeds(ctx, open.usrId, open.via) : [] };
        },
      },
    },
  },

  logout: {
    post: {
      description: "Logout current session",
      access: Access.USER,
      execute: async (_: unknown, ctx: Ctx) => {
        // A token signs in its actor while valid; logout would be undone by the next request.
        if (ctx.statelessAuth) throw new ApiError(409, "Nothing to log out — this request carries a credential, not a login");
        await logout(ctx);
        return { ok: true };
      },
    },
  },

  settings: settingsRoutes("app settings", Access.SUPERUSER, appSettingsRoot),

  "ctx-settings": settingsRoutes("user/session settings", Access.USER, ctxSettingsRoot),

};
