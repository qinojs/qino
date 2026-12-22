// How a field shows, how it is edited and what an edit stores, per type. An unknown type acts as
// `text`.
import { hee, sql } from "@qino/qino";
import { policyOf, sanitizeHtml } from "@qino/qino/cms";

import { parentOf } from "./query.ts";

import type { App } from "@qino/qino";
import type { Field } from "./query.ts";

type Type = {
  read(f: Field, v: unknown, app: App): string | Promise<string>;
  edit(f: Field, v: unknown, app: App): string | Promise<string>;
  /** The value to store; undefined stores nothing. */
  toDb?(f: Field, v: string): unknown;
};

const str = (v: unknown) => v == null ? "" : String(v);
const pad = (n: number) => String(n).padStart(2, "0");
const showDate = (d: Date) => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
const isInt = (f: Field) => ["int", "bigint"].includes(f.column.type);
const empty = (f: Field, v: string) => v === "" && f.column.nullable ? null : v;

const input = (f: Field, v: unknown, attrs = "") =>
  `<input data-f="${hee(f.name)}"${attrs}${f.column.nullable ? "" : " required"} value="${hee(v)}">`;

/** `value=Label` per line; a bare value is its own label. */
export const choices = (f: Field): [string, string][] =>
  f.str("choices").split(/\r?\n/).filter((l) => l.trim()).map((l) => {
    const i = l.indexOf("="); // the first "=" only: a label may hold one
    return i < 0 ? [l.trim(), l.trim()] : [l.slice(0, i).trim(), l.slice(i + 1).trim()];
  });

/** `2026-10-24 09:30:00` (or unix time in an integer column) as a Date. */
const asDate = (f: Field, v: unknown) => isInt(f) ? new Date(Number(v) * 1000) : new Date(str(v).replace(" ", "T"));

const text: Type = { read: (_f, v) => hee(v), edit: (f, v) => input(f, v) };

const types: Record<string, Type> = {
  text,
  textarea: {
    read: (f, v) => {
      const cut = Number(f.str("cut")), t = str(v);
      return hee(cut && t.length > cut ? t.slice(0, cut).replace(/\s+\S*$/, "") + "…" : t);
    },
    edit: (f, v) => `<textarea data-f="${hee(f.name)}">${hee(v)}</textarea>`,
  },
  html: {
    read: (_f, v, app) => `<div class=-html>${sanitizeHtml(str(v), policyOf(app))}</div>`,
    edit: (f, v, app) => `<div class=-html data-f="${hee(f.name)}" contenteditable>${sanitizeHtml(str(v), policyOf(app))}</div>`,
  },
  number: {
    read: (_f, v) => hee(v),
    edit: (f, v) => input(f, v, " type=number step=any"),
    toDb: empty,
  },
  decimal: {
    read: (f, v) => decimal(f, v),
    edit: (f, v) => input(f, v == null || v === "" ? "" : Number(v).toFixed(digits(f)), " type=number step=any"),
    toDb: empty,
  },
  checkbox: {
    read: (_f, v) => `<input type=checkbox disabled${Number(v) ? " checked" : ""}>`,
    edit: (f, v) => `<input type=checkbox data-f="${hee(f.name)}"${Number(v) ? " checked" : ""}>`,
    toDb: (_f, v) => Number(v) ? 1 : 0,
  },
  date: {
    read: (_f, v) => !v || str(v).startsWith("0000") ? "" : showDate(new Date(str(v).slice(0, 10) + "T00:00")),
    edit: (f, v) => input(f, str(v).slice(0, 10), " type=date"),
    toDb: empty,
  },
  datetime: {
    read: (f, v) => v == null || v === "" || (isInt(f) && !Number(v)) ? "" : (() => {
      const d = asDate(f, v);
      return `${showDate(d)}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    })(),
    edit: (f, v) => {
      const d = v == null || v === "" || (isInt(f) && !Number(v)) ? undefined : asDate(f, v);
      const local = d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}` : "";
      return input(f, local, " type=datetime-local");
    },
    toDb: (f, v) => !v ? (isInt(f) ? 0 : empty(f, "")) : isInt(f) ? Math.floor(Date.parse(v) / 1000) : v.replace("T", " "),
  },
  time: {
    read: (_f, v) => hee(v),
    edit: (f, v) => input(f, v, " type=time"),
    toDb: empty,
  },
  select: {
    read: (f, v) => hee(choices(f).find(([k]) => k === str(v))?.[1] ?? str(v)),
    edit: (f, v) => `<select data-f="${hee(f.name)}"><option value="">${choices(f).map(([k, label]) =>
      `<option value="${hee(k)}"${k === str(v) ? " selected" : ""}>${hee(label)}`).join("")}</select>`,
    toDb: empty,
  },
  reference: {
    async read(f, v, app) {
      const ref = await reference(f, app);
      return hee(ref && v != null ? await app.db.one`SELECT ${ref.label} FROM ${sql.id(ref.table)} WHERE ${sql.id(ref.key)} = ${v}` ?? v : v);
    },
    async edit(f, v, app) {
      const ref = await reference(f, app);
      if (!ref) return input(f, v);
      // the condition is the field's own setting, written by whoever configures the list: trusted SQL
      const where = f.str("ref_where").trim() || "1=1";
      const rows = await app.db.query`SELECT ${sql.id(ref.key)} AS k, ${ref.label} AS name FROM ${sql.id(ref.table)} WHERE ${sql.raw(where)} ORDER BY name`;
      return `<select data-f="${hee(f.name)}"><option value="">${rows.map((r) =>
        `<option value="${hee(r.k)}"${str(r.k) === str(v) ? " selected" : ""}>${hee(r.name)}`).join("")}</select>`;
    },
    toDb: empty,
  },
  image: {
    async read(f, v, app) {
      const [w, h] = size(f, 30, 20);
      const file = Number(v) ? await app.dbFiles.file(Number(v)) : undefined;
      return file && await file.exists() ? `<img src="${hee(await file.url({ w, h }))}" alt="" style="width:${w}px; height:${h}px; object-fit:contain">` : "";
    },
    async edit(f, v, app) {
      const [w, h] = size(f, 72, 48);
      const file = Number(v) ? await app.dbFiles.file(Number(v)) : undefined;
      const img = file && await file.exists() ? `<img src="${hee(await file.url({ w, h }))}" alt="">` : "";
      return fileTile(f, app, img, [w, h]);
    },
  },
  file: {
    async read(_f, v, app) {
      const file = Number(v) ? await app.dbFiles.file(Number(v)) : undefined;
      return file && await file.exists() ? `<a href="${hee(await file.url())}" target=_blank>${hee(file.name)}</a>` : "";
    },
    async edit(f, v, app) {
      const file = Number(v) ? await app.dbFiles.file(Number(v)) : undefined;
      if (!file || !await file.exists()) return fileTile(f, app, "", [72, 48]);
      const ext = String(file.name).match(/\.(\w{1,5})$/)?.[1] ?? "";
      const doc = `<u2-ico icon=description>📄</u2-ico>${ext ? `<span class=-ext>${hee(ext)}</span>` : ""}`;
      return fileTile(f, app, doc, [72, 48], await types.file.read(f, v, app));
    },
  },
};

/** An editable file field, as a tile: the image's preview or the file's type, else an empty frame. A click or a
 *  dropped file uploads (or replaces) — shown over the tile on hover —, the badge on its corner removes; a file's
 *  link comes after it. */
async function fileTile(f: Field, app: App, shown: string, [w, h]: number[], link = "") {
  const name = hee(f.name);
  const t = app.t.in("cms.cont.dbtable");
  const [upload, replace, remove] = await Promise.all([t`upload`, t`replace`, t`remove`]);
  const pick = shown ? replace : upload;
  const inner = shown
    ? `${shown}<span class=-hint><u2-ico icon=upload>⤒</u2-ico>${hee(replace)}</span>`
    : `<u2-ico icon=upload>⤒</u2-ico><span>${hee(upload)}</span>`;
  const tile = `<button type=button class="-tile${shown ? "" : " -empty"}" data-upload="${name}" title="${hee(pick)}" ` +
    `aria-label="${hee(pick)}" style="width:${w}px; height:${h}px">${inner}</button>`;
  const badge = shown
    ? `<button type=button class=-remove data-clear="${name}" title="${hee(remove)}" aria-label="${hee(remove)}"><u2-ico icon=close>✕</u2-ico></button>`
    : "";
  return `<span class=-file><span class=-box>${tile}${badge}</span>${link}</span>`;
}

const digits = (f: Field) => Number(f.column.length.split(",")[1] ?? 2);
function decimal(f: Field, v: unknown) {
  if (v == null || v === "") return "";
  return Number(v).toFixed(digits(f)).replace(/\B(?=(\d{3})+(?!\d))/g, "'");
}
/** `size` as `30x20`, else the defaults. */
const size = (f: Field, w: number, h: number) => {
  const [sw, sh] = f.str("size").split("x").map(Number);
  return [sw || w, sh || h];
};

/** The table a reference points to, its key, and what names its rows: `ref_label` — a column or
 *  an expression, written by whoever configures the list: trusted SQL —, else title, name or the key. */
async function reference(f: Field, app: App) {
  const table = parentOf(app, f.table, f.column.name, await app.db.listTables());
  if (!table) return;
  const columns = await app.db.columns(table);
  const names = columns.map((c) => String(c.Field));
  const key = String(columns.find((c) => c.Key === "PRI")?.Field ?? "id");
  const label = f.str("ref_label").trim();
  const name = label ? (names.includes(label) ? sql.id(label) : sql.raw(label))
    : sql.id(names.includes("title") ? "title" : names.includes("name") ? "name" : key);
  return { table, key, label: name };
}

export const TYPES = Object.keys(types);

const type = (f: Field): Type => types[f.type] ?? text;

/** The cell as the field shows it: editable where `edit`, else to read. */
export const show = (f: Field, v: unknown, app: App, edit: boolean): Promise<string> =>
  Promise.resolve(type(f)[edit && f.own ? "edit" : "read"](f, v, app));

/** The value an edit stores; undefined when nothing is to be stored. */
export const toDb = (f: Field, v: string): unknown => (type(f).toDb ?? ((_f: Field, x: string) => x))(f, v);
