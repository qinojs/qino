import { unixTime } from "@qino/qino";

import type { App, Row } from "@qino/qino";

export type FieldDef = {
  key: string;
  label: string;
  type: "text" | "textarea" | "number" | "url" | "date" | "boolean" | "select";
  options?: string[];
};

export function parseFields(json: unknown): FieldDef[] {
  try {
    const parsed = JSON.parse(String(json ?? "[]"));
    return Array.isArray(parsed) ? parsed.filter((f) => f && typeof f.key === "string") : [];
  } catch {
    return [];
  }
}

export async function saveFieldGroup(app: App, slug: string, title: string, fields: FieldDef[]): Promise<void> {
  const cleanSlug = slug.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
  const json = JSON.stringify(fields);
  const now = unixTime();
  const exists = await app.db.one`SELECT 1 FROM wp_field_group WHERE slug = ${cleanSlug}`;
  if (exists) {
    await app.db.exec`UPDATE wp_field_group SET title = ${title.trim()}, fields_json = ${json}, updated = ${now} WHERE slug = ${cleanSlug}`;
  } else {
    await app.db.table("wp_field_group").insert({ slug: cleanSlug, title: title.trim(), fields_json: json, updated: now });
  }
}

export async function getPageFields(app: App, pageId: number, groupSlug: string): Promise<Record<string, string>> {
  const rows = await app.db.query<Row>`SELECT field_key, value FROM wp_field_value WHERE page_id = ${pageId} AND group_slug = ${groupSlug}`;
  const out: Record<string, string> = {};
  for (const r of rows) out[String(r.field_key)] = String(r.value ?? "");
  return out;
}

export async function setPageFields(app: App, pageId: number, groupSlug: string, values: Record<string, string>): Promise<void> {
  for (const [key, value] of Object.entries(values)) {
    const exists = await app.db.one`SELECT 1 FROM wp_field_value WHERE page_id = ${pageId} AND group_slug = ${groupSlug} AND field_key = ${key}`;
    if (exists) {
      await app.db.exec`UPDATE wp_field_value SET value = ${value} WHERE page_id = ${pageId} AND group_slug = ${groupSlug} AND field_key = ${key}`;
    } else {
      await app.db.exec`INSERT INTO wp_field_value (page_id, group_slug, field_key, value) VALUES (${pageId}, ${groupSlug}, ${key}, ${value})`;
    }
  }
}
