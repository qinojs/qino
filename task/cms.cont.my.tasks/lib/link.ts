import { html, Output } from "@qino/qino";
import { linkedTask } from "@qino/qino/task";
import * as u2 from "@qino/qino/u2";

import type { Ctx, HtmlString } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

type Render = (node: Node, args: { ctx: Ctx; vars?: Record<string, unknown> }) => Promise<HtmlString>;

const CSS = "body{min-height:0;margin:0;padding:1rem;box-sizing:border-box}";

/**
 * The page behind a link to a task: the tree of it, to work on, with no layout around. It may stand in a frame on any
 * site: who has the link has the access, there is no cookie to misuse. `?list` answers with the list alone.
 */
export async function linkPage(ctx: Ctx, name: string, { render, list }: { render: Render; list: Render }): Promise<never> {
  const { app, req, res } = ctx, t = app.t.in(name), task = await linkedTask(ctx);
  if (!task) return u2.page(ctx, await t`This link is no longer valid`, html``, { status: 404 });
  // what the block asks of its node: the app, and the task it is set to
  const node = { app, settings: { task: () => task } } as unknown as Node;
  if ("list" in req.query) throw new Output(String(await list(node, { ctx, vars: { done: "done" in req.query } })), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } });

  await u2.identity(ctx).catch(() => {}); // the look is a nicety
  u2.assets(ctx, ["u2/auto.js", "css/norm/norm.css", "css/base/base.css", "css/classless/variables.css", "css/classless/classless.css"]);
  const doc = res.html, pub = `${req.moduleUrl}${name}/pub/`;
  doc.inlineStyles.add(CSS);
  doc.styles.add(pub + "main.css");
  doc.scripts.add(pub + "link.js");
  doc.title = String(await app.db.one`SELECT title FROM task WHERE id = ${task}` ?? "");
  doc.meta.robots = "noindex, nofollow";
  res.headers.set("Referrer-Policy", "no-referrer");
  res.csp["frame-ancestors"] = { "*": true };
  doc.content = html`<main qcms-mod=cont.my.tasks.link>${await render(node, { ctx })}</main>`.html;
  throw new Output();
}
