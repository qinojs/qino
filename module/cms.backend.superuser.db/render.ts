import { html } from "@qino/qino";

import { renderTables } from "./view/tables.ts";
import { renderDiff } from "./view/diff.ts";
import { renderModules } from "./view/modules.ts";
import { renderConflicts } from "./view/conflicts.ts";

import type { HtmlString, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

type ViewKey = "tables" | "diff" | "modules" | "conflicts";

export async function render(node: Node, { ctx }: { ctx: Ctx }): Promise<HtmlString> {
  const app = node.app;

  const { db, t } = app;
  const modules = app.modules.all();
  const view = (ctx.req.query.view ?? "tables") as ViewKey;
  const table = ctx.req.query.table ?? "";

  const dispatch: Record<ViewKey, () => Promise<HtmlString | string> | HtmlString | string> = {
    tables:    () => renderTables(app, db, modules, table),
    diff:      () => renderDiff(app, db),
    modules:   () => renderModules(app, modules),
    conflicts: () => renderConflicts(app, modules),
  };

  const u = ctx.req.url.toURL(); u.searchParams.delete("table");
  const labels: Record<ViewKey, Promise<string>> = { tables: t`Tables`, diff: t`Diff`, modules: t`Modules`, conflicts: t`Conflicts` };
  const nav = await Promise.all(Object.entries(labels).map(([key, label]) => {
    u.searchParams.set("view", key);
    return html.async`<a class="-nav-item${view === key ? " -active" : ""}" href="${u.search}">${label}</a>`;
  }));

  const content = (dispatch[view] ?? dispatch.tables)();

  return html.async`<div>
  <div class=u2-card>
    <div class=-head>DB Manager</div>
    <nav class=-nav>${nav}</nav>
  </div>
  ${content}
</div>`;
}
