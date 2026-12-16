import { test } from "node:test";
import { strFromU8, unzipSync } from "fflate";
import { AccessError, App, Ctx, fs, invoke, Output, requestStorage, runAs } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { assertEquals, assertRejects } from "@qino/qino/tests";

import { Field, Query } from "../lib/query.ts";
import { choices } from "../lib/types.ts";
import { cms as dbtable, route } from "../plugin.ts";

import type { Node } from "@qino/qino/cms";

async function setup() {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms").add("cms.cont.dbtable");
  await app.init();
  await app.db.exec`CREATE TABLE school (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)`;
  await app.db.exec`CREATE TABLE pupil (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT, school_id INTEGER, owner INTEGER, photo INTEGER)`;
  await app.db.exec`INSERT INTO school (name) VALUES ('North'), ('South')`;
  await app.db.exec`INSERT INTO pupil (name, school_id, owner) VALUES ('Anna', 1, 7), ('Ben', 2, 7), ('Cleo', 1, 8)`;
  await app.db.loadTables();
  const page = await (await cms(app).node(1)).createChild({ access: 1, online_start: 0 });
  const ctx = await Ctx.create(app, new Request("http://qino.test/?id=7"), { appUrl: "/" });
  ctx.sess = await app.sessions.load();
  ctx.lang = app.languages.def;
  ctx.initSettings();
  const run = <T>(fn: () => Promise<T>) => requestStorage.run(ctx, fn);
  const close = async () => {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  };
  return { app, page, run, close };
}

const list = (node: Node) => node.createCont({
  module: "cms.cont.dbtable",
  settings: {
    table: "pupil", order: "name",
    field_order: "name,school,owner",
    fields: {
      name: { type: "text", edit: true, insert: true, search: true, sort: true },
      school: { path: "school_id.name" },
      owner: { fix: true, default: "{id}" },
    },
  },
});

test("cms.cont.dbtable: fields along references, bounded by a fixed field, searched", async () => {
  const { page, run, close } = await setup();
  try {
    const node = await list(page);
    const out = await run(async () => String(await node.htmlRaw()));
    // only the owner's rows (?id=7), with the school's name joined, in the configured order
    const rows = [...out.matchAll(/<tr data-row="(\d+)"><td><input data-f="name"[^>]*value="(\w+)"><td>(\w+)/g)].map((m) => m.slice(1).join(" "));
    assertEquals(rows, ["1 Anna North", "2 Ben South"], out);
    assertEquals(out.includes("Cleo"), false);

    await run(() => dbtable.node.api(node, { do: "search", value: "be", id: "7" }));
    const searched = await run(async () => String(await node.htmlRaw()));
    assertEquals([searched.includes("Ben"), searched.includes("Anna")], [true, false]);
  } finally {
    await close();
  }
});

test("cms.cont.dbtable: columns of one row pointing here, chosen by ref_where", async () => {
  const { app, page, run, close } = await setup();
  try {
    await app.db.exec`CREATE TABLE contact (type TEXT, address TEXT, pupil_id INTEGER, school_id INTEGER, main INTEGER, PRIMARY KEY (type, address))`;
    await app.db.exec`INSERT INTO contact VALUES ('email', 'b@x', 1, 2, 1), ('email', 'a@x', 1, 1, 0), ('email', 'c@x', 1, 1, 1), ('phone', '1', 2, 1, 1)`;
    await app.db.exec`ALTER TABLE pupil ADD COLUMN pupil_id INTEGER`;
    await app.db.exec`UPDATE pupil SET pupil_id = 1 WHERE id > 1`;
    await app.db.loadTables();
    const ref_where = "type = 'email' AND contact.main = 1";
    const node = await page.createCont({
      module: "cms.cont.dbtable",
      settings: { table: "pupil", order: "mail DESC, name", field_order: "name,mail,main,school,any,child,last", fields: {
        name: { search: true },
        mail: { path: "contact-pupil_id.address", ref_where, search: true, sort: true, filter: true, edit: true },
        main: { path: "contact-pupil_id.main", ref_where },
        school: { path: "contact-pupil_id.school_id.name", ref_where }, // on along a reference
        any: { path: "contact-pupil_id.address" }, // another row of the same table
        child: { path: "pupil-pupil_id.name" }, // a table pointing to itself
        last: { path: "contact-pupil_id.address", ref_where: "type = 'email'", ref_order: "school_id = 1 DESC, address DESC" },
      } },
    });
    const rows = (state = {}) => run(async () => (await (await Query.of(node, { user: state }))!.rows(app.db)).map((r) =>
      [r.name, r.mail, r.main, r.school, r.any, r.child, r.last].map((v) => v ?? "-").join(" ")));
    // two main addresses: the first by key, and Anna shows once; without one a row stays
    assertEquals(await rows(), ["Anna b@x 1 South a@x Ben c@x", "Ben - - - 1 - -", "Cleo - - - - - -"]);
    assertEquals(await rows({ search: "b@" }), ["Anna b@x 1 South a@x Ben c@x"]);
    assertEquals(await rows({ filters: { mail: "b@x" } }), ["Anna b@x 1 South a@x Ben c@x"]);
    const q = (await run(() => Query.of(node)))!;
    assertEquals(await q.count(app.db), 3);
    assertEquals([...(await q.select()).parts.map((p) => "text" in p ? p.text : "").join("").matchAll(/LEFT JOIN/g)].length, 5); // mail, main and school share one
    assertEquals(await run(() => dbtable.node.api(node, { do: "update", row: 1, field: "mail", value: "X" })), { error: "not editable" });

    await app.settings.core.url("https://example.test/");
    const su = Number(await app.db.table("usr").insert({ username: "su@example.test", active: 1, superuser: 1 }));
    const api = (vars: Record<string, unknown>) => runAs(app, su, "test", () => dbtable.node.api(node, vars)) as Promise<Record<string, unknown>>;
    assertEquals(((await api({ do: "columns", table: "pupil" })).children as string[]).sort(), ["contact-pupil_id", "pupil-pupil_id"]);
    assertEquals(await api({ do: "add", path: "contact-pupil_id.type" }), { name: "type" });
    assertEquals(await api({ do: "add", path: "school-name.id" }), { error: "unknown column" }); // points nowhere
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    await close();
  }
});

test("cms.cont.dbtable: a row the list does not reach is not touched", async () => {
  const { app, page, run, close } = await setup();
  try {
    const node = await list(page);
    // Cleo belongs to owner 8: out of reach for the list of owner 7
    assertEquals(await run(() => dbtable.node.api(node, { do: "update", row: 3, field: "name", value: "X", id: "7" })), { error: "not editable" });
    assertEquals(await app.db.one`SELECT name FROM pupil WHERE id = 3`, "Cleo");
    assertEquals(await run(() => dbtable.node.api(node, { do: "update", row: 1, field: "name", value: "Ann", id: "7" })), { value: "Ann" });
    // a joined field is never written
    assertEquals(await run(() => dbtable.node.api(node, { do: "update", row: 1, field: "school", value: "X", id: "7" })), { error: "not editable" });
    // a new row takes the fixed value
    const { id } = await run(() => dbtable.node.api(node, { do: "insert", values: { owner: 99 }, id: "7" })) as unknown as { id: number };
    assertEquals(await app.db.one`SELECT owner FROM pupil WHERE id = ${id}`, 7);
    // a file field is set by an upload only: an id typed in could point at anyone's file
    const photos = await page.createCont({ module: "cms.cont.dbtable", settings: { table: "pupil", fields: { photo: { type: "image", edit: true, insert: true } } } });
    assertEquals(await run(() => dbtable.node.api(photos, { do: "update", row: 1, field: "photo", value: "5" })), { error: "not editable" });
    const added = await run(() => dbtable.node.api(photos, { do: "insert", values: { photo: 5 } })) as unknown as { id: number };
    assertEquals(await app.db.one`SELECT photo FROM pupil WHERE id = ${added.id}`, null);
    // a list asking for no field adds no rows
    const closed = await page.createCont({ module: "cms.cont.dbtable", settings: { table: "pupil", fields: { name: { edit: true } } } });
    assertEquals(await run(() => dbtable.node.api(closed, { do: "insert", values: {} })), { error: "not insertable" });
  } finally {
    await close();
  }
});

test("cms.cont.dbtable: the widget adds a column along a reference and removes it", async () => {
  const { app, page, close } = await setup();
  try {
    const node = await list(page);
    await app.settings.core.url("https://example.test/");
    const su = Number(await app.db.table("usr").insert({ username: "su@example.test", active: 1, superuser: 1 }));
    const api = (vars: Record<string, unknown>) => runAs(app, su, "test", () => dbtable.node.api(node, vars)) as Promise<Record<string, unknown>>;
    assertEquals(await api({ do: "add", path: "school_id.id" }), { name: "id" });
    assertEquals(String(await node.settings.field_order), "name,school,owner,id");
    assertEquals(await api({ do: "remove", name: "id" }), { name: "id" });
    assertEquals(String(await node.settings.field_order), "name,school,owner");
    assertEquals(Object.keys(JSON.parse(String((await node.cms.node(node.id)).vs.settings)).fields), ["name", "school", "owner"]);
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    await close();
  }
});

test("cms.cont.dbtable: the list downloads as Excel file, as CSV on request", async () => {
  const { app, page, run, close } = await setup();
  try {
    const node = await list(page);
    const download = (query: string) => run(async () => {
      const ctx = await Ctx.create(app, new Request(`http://qino.test/?id=7&dbtable_export=${node.id}${query}`), { appUrl: "/" });
      ctx.sess = await app.sessions.load();
      ctx.lang = app.languages.def;
      ctx.initSettings();
      return requestStorage.run(ctx, async () => route(app, ctx)).then(() => null, (e) => e);
    });
    assertEquals(await download("") instanceof Output, false); // not switched on
    await node.settings.export(true);

    const excel = await download("");
    const sheet = strFromU8(unzipSync(excel.body)["xl/worksheets/sheet1.xml"]);
    const rows = [...sheet.matchAll(/<row .*?<\/row>/g)].map(([row]) => [...row.matchAll(/<c r="([A-Z]+)/g)].map((m) => m[1]).join(""));
    assertEquals(rows, ["AB", "AB", "AB"], sheet); // head and two rows, a column per field
    assertEquals([sheet.includes("Anna"), sheet.includes("Cleo")], [true, false]);

    const plain = await download("&format=csv");
    assertEquals(String(plain.body).includes('"Anna","North"'), true, String(plain.body));
  } finally {
    await close();
  }
});

test("cms.cont.dbtable: a choice's label may hold a \"=\"", () => {
  const f = Object.assign(new Field(), { set: { choices: "a=x = 1\nb\nc = C" } });
  assertEquals(choices(f), [["a", "x = 1"], ["b", "b"], ["c", "C"]]);
});

test("cms.cont.dbtable: an editor neither inserts a list nor changes what it reaches", async () => {
  const { app, page, close } = await setup();
  try {
    await app.settings.core.url("https://example.test/");
    const node = await list(page);
    const usr = async (superuser: number) => Number(await app.db.table("usr").insert({ username: `u${superuser}@example.test`, active: 1, superuser }));
    const editor = await usr(0), su = await usr(1);
    await page.changeUser(editor, 3);
    await node.changeUser(editor, 3);
    const call = (who: number, method: string, path: string, input: Record<string, unknown> = {}) =>
      runAs(app, who, "test", () => invoke(app.apiTree, method, `cms/node/${path}`, { input }));
    const stored = async () => JSON.parse(String(await app.db.one`SELECT settings FROM page WHERE id = ${node.id}`));
    const before = await stored();

    const refused = (path: string, value: unknown) => assertRejects(() => call(editor, "PUT", path, { value }), AccessError);
    await refused(`${node.id}/settings/table`, "usr");
    await refused(`${node.id}/settings/where`, "1=1");
    await refused(`${node.id}/settings/fields/pw`, { edit: true });
    await refused(`${node.id}/settings/delete`, true);
    await refused(`${node.id}/settings`, { table: "usr" });
    await assertRejects(() => call(editor, "DELETE", `${node.id}/settings/fields`), AccessError);
    assertEquals(await stored(), before);
    // nor does the node keep the refused value in memory
    const fresh = await cms(app).node(node.id);
    assertEquals([JSON.parse(String(fresh.vs.settings)).table, String(await fresh.settings.table)], ["pupil", "pupil"]);

    // no detour over another module
    await assertRejects(() => call(editor, "POST", `${page.id}/contents`, { module: "cms.cont.dbtable" }), AccessError);
    const other = await page.createCont({ module: "cms.cont.flexible" });
    await call(editor, "PUT", `${other.id}/settings/table`, { value: "usr" });
    await assertRejects(() => call(editor, "PUT", `${other.id}/module`, { module: "cms.cont.dbtable" }), AccessError);
    // not even when a site opens the module to editors: what the list reaches stays the superuser's
    const open = new AbortController();
    cms(app).on("module:access", (e) => { e.access = 3; }, { signal: open.signal });
    await assertRejects(() => call(editor, "PUT", `${other.id}/module`, { module: "cms.cont.dbtable" }), AccessError);
    await call(editor, "POST", `${page.id}/contents`, { module: "cms.cont.dbtable" });
    open.abort();

    // how it shows stays the editor's, and the data too
    await call(editor, "PUT", `${node.id}/settings/limit`, { value: 5 });
    assertEquals((await stored()).limit, 5);
    const ask = (who: number, vars: Record<string, unknown>) => runAs(app, who, "test", async () => dbtable.node.api(await cms(app).node(node.id), vars));
    assertEquals(await ask(editor, { do: "update", row: 1, field: "name", value: "Ann", id: "7" }), { value: "Ann" });
    assertEquals(await ask(editor, { do: "add", path: "photo" }), { error: "no access" });

    await call(su, "PUT", `${node.id}/settings/where`, { value: "pupil.id > 1" });
    assertEquals((await stored()).where, "pupil.id > 1");
    await new Promise((resolve) => setTimeout(resolve, 50));
  } finally {
    await close();
  }
});
