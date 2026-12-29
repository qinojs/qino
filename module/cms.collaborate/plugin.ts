import { Access, Output, s } from "@qino/qino";
import { cms, cmsCtx } from "@qino/qino/cms";

import { hub, nameOf } from "./hub.ts";

import type { ApiTree, App, Ctx } from "@qino/qino";
import type { Stream } from "./hub.ts";

const PING_MS = 25_000;
/** The browser reconnects by itself, which checks login and access again. */
const LIFETIME_MS = 10 * 60_000;
const MAX_LENGTH = 2000;
const ENCODER = new TextEncoder();

/** Columns of a block that show; `basis` and `sort` say where it stands. */
const SHOWN = ["basis", "sort", "module", "settings", "visible", "online_start", "online_end"];

const client = s.string().describe("Id the open page gave itself");

export const api: ApiTree = {
  node: {
    ":node": {
      paramSchema: s.number().describe("Id of the page's node"),
      stream: {
        get: {
          description: "Server-Sent Events for an open page: who edits it, and what others changed",
          access: Access.USER,
          query: s.object({ client, since: s.number() }),
          guard: async ({ node }: { node: number }, ctx: Ctx) => (await (await cms(ctx.app).node(Number(node))).access()) > 1,
          execute: async ({ node, client, since }: { node: number; client: string; since: number }, ctx: Ctx) => {
            const title = (await (await cms(ctx.app).node(node)).showTitle()).plain();
            throw new Output(open(ctx, { node, client, title }, Number(ctx.req.header("last-event-id")) || since), {
              headers: {
                "content-type": "text/event-stream; charset=utf-8",
                "cache-control": "no-cache, no-store",
                "x-accel-buffering": "no",
              },
            });
          },
        },
      },
    },
  },
  message: {
    post: {
      description: "Write to the others who have the page open for editing. Not stored: kept in memory for a while",
      access: Access.USER,
      input: s.object({ client, value: s.string(), text: s.number().describe("Id of the text it is about, 0: none"), lang: s.string() }),
      execute: ({ client, value, text, lang }: { client: string; value: string; text: number; lang: string }, ctx: Ctx) => {
        value = value.trim().slice(0, MAX_LENGTH);
        if (value) hub(ctx.app).say(ctx.user, client, { value, text, lang });
        return {};
      },
    },
  },
  editing: {
    put: {
      description: "Tell the others which text is being edited (0: none)",
      access: Access.USER,
      input: s.object({ client, text: s.number(), lang: s.string() }),
      execute: ({ client, text, lang }: { client: string; text: number; lang: string }, ctx: Ctx) => {
        hub(ctx.app).editing(ctx.user, client, { text, lang });
        return {};
      },
    },
  },
};

function open(ctx: Ctx, page: Pick<Stream, "node" | "client" | "title">, since: number) {
  const all = hub(ctx.app);
  let stream: Stream, timers: ReturnType<typeof setTimeout>[] = [];
  const leave = () => {
    timers.forEach(clearTimeout);
    all.leave(stream);
  };
  return new ReadableStream<Uint8Array>({
    start(out) {
      const write = (chunk: string) => {
        try { out.enqueue(ENCODER.encode(chunk)); } catch { leave(); }
      };
      const close = () => {
        leave();
        try { out.close(); } catch { /* the browser was first */ }
      };
      stream = {
        ...page, user: ctx.user!, name: nameOf(ctx.user), text: 0, lang: "", close,
        send: (message) => write((message.seq ? `id: ${message.seq}\n` : "") + `data: ${JSON.stringify(message)}\n\n`),
      };
      all.open(stream, since);
      timers = [setInterval(() => write(": ping\n\n"), PING_MS), setTimeout(close, LIFETIME_MS)];
    },
    cancel: leave,
  });
}

export function init(app: App, { signal }: { signal: AbortSignal }): void {
  const all = hub(app); // from now on it remembers changes
  for (const name of ["table:insert-after", "table:update-after"] as const) {
    app.db.on(name, (e) => {
      if (String(e.table) !== "text_lang" || !("text" in (e.data ?? {}))) return;
      const { text_id, lang } = { ...e.table.entryIdValues(e.id), ...e.data };
      // not awaited: nobody waits for the others to be told
      app.db.afterCommit(() => all.changed({ id: Number(text_id), lang: String(lang), text: String(e.data.text ?? "") }));
    }, { signal });
  }
  for (const name of ["table:insert-after", "table:update-after", "table:delete-after"] as const) {
    app.db.on(name, (e) => {
      const table = String(e.table);
      if (table === "file" && "md5" in (e.data ?? {})) app.db.afterCommit(() => all.fileChanged(Number(e.id)));
      if (table !== "page" && table !== "page_file") return;
      const row = { ...e.table.entryIdValues(e.id), ...e.data };
      const update = name === "table:update-after";
      if (table === "page" && update && !SHOWN.some((column) => column in e.data)) return;
      const change = table === "page_file" ? { id: Number(row.page_id) } : {
        id: Number(row.id), parent: Number(row.basis) || 0, moved: !update || "basis" in e.data || "sort" in e.data,
      };
      app.db.afterCommit(() => all.nodeChanged(change));
    }, { signal });
  }
  signal.addEventListener("abort", () => all.close(), { once: true });

  cms(app).on("page:render-after", async ({ ctx }) => {
    const { editmode, mainNode } = cmsCtx(ctx);
    if (!editmode || !mainNode || ctx.req.query.cms_noFrontend !== undefined || !await mainNode.edit()) return;
    const { html } = ctx.res, pub = ctx.req.moduleUrl + "cms.collaborate/pub/";
    // changes after the start of this request may be missing in what it renders
    const since = Math.floor(Date.now() - performance.now() + ctx.req.time);
    (html.jsData.qino ??= {})["cms.collaborate"] = { since };
    html.scripts.add(pub + "main.js");
    html.styles.add(pub + "main.css");
  }, { signal });
}
