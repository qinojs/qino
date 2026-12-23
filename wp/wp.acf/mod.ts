import { unixTime } from "@qino/qino";

import { parseDefinitions } from "./pub/definitions.mjs";

import type { App } from "@qino/qino";

export { parseDefinitions };

export type Rule = { field?: string; param?: string; operator: string; value: string };
export type Layout = { key: string; label: string; name: string; sub_fields: FieldDef[]; min?: number; max?: number };
export type FieldDef = {
  key: string;
  name: string;
  label: string;
  type: string;
  choices?: Record<string, string>;
  sub_fields?: FieldDef[];
  layouts?: Record<string, Layout> | Layout[];
  clone?: string[];
  prefix_name?: number;
  prefix_label?: number;
  display?: string;
  conditional_logic?: Rule[][] | 0 | false;
  required?: number | boolean;
  default_value?: unknown;
  min?: number;
  max?: number;
  multiple?: number;
  maxlength?: number;
  [setting: string]: unknown;
};

export type Definition = {
  key: string;
  title: string;
  fields?: FieldDef[];
  location?: Rule[][];
  active?: boolean;
  menu_order?: number;
  [setting: string]: unknown;
};

export type Values = Record<string, unknown>;

export async function definitions(app: App): Promise<Definition[]> {
  const rows = await app.db.col`SELECT fields_json FROM wp_field_group ORDER BY title`;
  return rows.map(json => JSON.parse(String(json)));
}

export async function importDefinitions(app: App, input: unknown) {
  const items = parseDefinitions(input);
  await app.db.transaction(async () => {
    const table = app.db.table("wp_field_group");
    for (const item of items) {
      const slug = item.key;
      const vals = { title: item.title, fields_json: JSON.stringify(item), updated: unixTime() };
      const id = await app.db.one`SELECT id FROM wp_field_group WHERE slug = ${slug}`;
      if (id == null) await table.insert({ slug, options_json: "{}", ...vals }); // MySQL has no default for text columns
      else await table.update(Number(id), vals);
    }
  });
  return items;
}

export function optionStorage(postId: unknown) {
  return !postId || postId === "option" ? "options" : String(postId);
}

export async function getPageFields(app: App, pageId: number, group: string): Promise<Values> {
  const rows = await app.db.query`SELECT field_key, value FROM wp_field_value WHERE page_id = ${pageId} AND group_slug = ${group}`;
  return Object.fromEntries(rows.map(r => [r.field_key, JSON.parse(String(r.value))]));
}

export async function setPageFields(app: App, pageId: number, group: string, values: Values): Promise<void> {
  const table = app.db.table("wp_field_value");
  await app.db.transaction(async () => {
    await Promise.all(Object.entries(values).map(([field_key, value]) =>
      table.ensure({ page_id: pageId, group_slug: group, field_key, value: JSON.stringify(value) })));
  });
}
