// deno-lint-ignore-file no-explicit-any
import { html } from "@qino/qino";

import { buildModuleTableIndex } from "../lib/analyze.ts";

import type { HtmlString, App } from "@qino/qino";

type FieldOrigins = Record<string, Record<string, string[]>>;

function chip(kind: "table" | "field", name: string, mods: string[], definedByLabel: string) {
  const cls = `-${kind}-chip`;
  if (mods.length < 2) return html`<span class="${cls}">${name}</span>`;
  const title = `${definedByLabel}: ${mods.join(", ")}`;
  return html`<span class="${cls} -shared" title="${title}">${name}</span>`;
}

export async function renderModules(app: App, modules: Map<string, any>): Promise<HtmlString> {
  const t = app.t;
  const index = buildModuleTableIndex(modules);
  const tableMods: Record<string, string[]> = {};
  const origins: FieldOrigins = {};
  for (const modName of Object.keys(index).sort()) {
    for (const [table, fields] of Object.entries(index[modName])) {
      (tableMods[table] ??= []).push(modName);
      for (const field of fields) ((origins[table] ??= {})[field] ??= []).push(modName);
    }
  }
  const [tablesLabel, fieldsLabel, definedByLabel] = await Promise.all([t`tables`, t`fields`, t`defined by`]);
  const moduleRows = [...modules.keys()].sort().flatMap((modName) => {
    const tables = index[modName];
    if (!tables) return [];

    const entries = Object.entries(tables).sort(([a], [b]) => a.localeCompare(b));
    const fieldCount = entries.reduce((sum, [, fields]) => sum + fields.length, 0);

    return entries.map(([table, fields], i) => html`<tr>
      ${i ? "" : html`<td rowspan="${entries.length}" style="font-family:monospace;vertical-align:top">${modName}<br><small>${entries.length} ${tablesLabel} &middot; ${fieldCount} ${fieldsLabel}</small>`}
      <td style="font-family:monospace">${chip("table", table, tableMods[table] ?? [], definedByLabel)}
      <td style="text-align:right">${fields.length}
      <td style="font-family:monospace;font-size:.9em">${
        fields.sort().map(field => chip("field", field, origins[table]?.[field] ?? [], definedByLabel))
      }`);
  });

  if (!moduleRows.length) return html.async`<div class=u2-card><div>${t`No modules with dbSchema.`}</div></div>`;

  const grouped = Object.values(index), moduleCount = grouped.length;
  const tableCount = grouped.reduce((sum, tables) => sum + Object.keys(tables).length, 0);
  const fieldCount = grouped.reduce((sum, tables) =>
    sum + Object.values(tables).reduce((s, fields) => s + fields.length, 0), 0);

  return html.async`<div class=u2-card>
    <div class=-head>${t`Modules with DB schema`} <small>${moduleCount} ${t`modules`} &middot; ${tableCount} ${tablesLabel} &middot; ${fieldCount} ${fieldsLabel}</small></div>
    <table class=u2-table>
      <thead>
        <tr>
          <th>${t`Module`}
          <th>${t`Table`}
          <th style="text-align:right">${t`Fields`}
          <th>${t`Field names`}
      <tbody>${moduleRows}
    </table>
  </div>`;
}
