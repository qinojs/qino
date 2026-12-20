import { Output } from "@qino/qino";
import { AiError } from "@qino/qino/ai";

import { answers, BadRequest } from "./lib/answers.ts";
import { exhausted, identify, overview, setUserBudget } from "./lib/clients.ts";
import { Meter } from "./lib/meter.ts";
import { ROUTE } from "./mod.ts";

import type { App } from "@qino/qino";
import type { Caller } from "./lib/clients.ts";

export { default as dbSchema } from "./dbschema.json" with { type: "json" };

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  app.on("ai:call", (call) => Meter.current?.count(app, call), { signal });
  // before the request gets a session and a log entry: callers have no cookies, and what is asked stays out of the log
  app.on("request-start", async ({ request, base }) => {
    const path = new URL(request.url).pathname.slice(base.length);
    if (!path.startsWith(ROUTE)) return;
    const res = await handle(app, request, path.slice(ROUTE.length))
      .catch((e) => (console.error("[ai.proxy]", e), fail(500, "Internal error")));
    throw new Output(res.body, { status: res.status, headers: res.headers });
  }, { signal });
}

const fail = (status: number, message: string) => Response.json({ error: { message, code: status } }, { status });

/** A form's fields; one that repeats (DeepL's `text`) as a list. */
const fields = (form: FormData | URLSearchParams) => Object.fromEntries([...new Set(form.keys())].map((name) => {
  const all = form.getAll(name);
  return [name, all.length > 1 ? all : all[0]];
}));

async function handle(app: App, request: Request, path: string): Promise<Response> {
  const caller = await identify(app, request.headers.get("authorization") ?? "");
  if (!caller) return fail(401, "Invalid key");
  if (path === "users") return users(app, caller, request);
  if (!Object.hasOwn(answers, path)) return fail(404, `There is no "${path}" here`);
  if (request.method !== "POST") return fail(405, "POST only");
  const over = await exhausted(app, caller);
  if (over) return fail(402, over);

  const type = request.headers.get("content-type") ?? "";
  const body = await (type.startsWith("multipart/form-data") ? request.formData().then(fields)
    : type.startsWith("application/x-www-form-urlencoded") ? request.text().then((t) => fields(new URLSearchParams(t)))
    : request.json()).catch(() => undefined);
  if (!body || typeof body !== "object") return fail(400, "The body is no JSON or form");
  const meter = new Meter(caller);
  try { return await meter.run(() => answers[path]({ app, body, meter, signal: request.signal })); }
  catch (e) {
    if (e instanceof BadRequest) return fail(400, e.message);
    // All models were tried. 424 and not 502: an app using ai rests a provider after a 5xx, which would
    // take everything from it because one kind of call fails.
    // What the providers said may name this app's account: for the client, not for its users.
    if (e instanceof AiError) return fail(e.status === 504 ? 504 : 424, caller.user ? "No model could answer" : e.message);
    throw e;
  }
}

/** Budgets and use of a client's users, for the client itself: GET lists, POST sets `{ name, budget }`. */
async function users(app: App, { client, user }: Caller, request: Request): Promise<Response> {
  if (user) return fail(403, "This takes the client's key");
  if (request.method === "POST") {
    const { name, budget } = await request.json().catch(() => ({}));
    try { await setUserBudget(app, client, String(name ?? ""), budget); }
    catch (e) { return fail(400, (e as Error).message); }
  }
  return Response.json(await overview(app, client));
}
