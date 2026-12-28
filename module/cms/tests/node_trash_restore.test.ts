import { test } from "node:test";
import { AccessError, App, fs, runAs } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { assertEquals, assertRejects } from "@qino/qino/tests";

import { nodeRemove, nodeRestore } from "../api-exports.ts";

async function withTree(fn: (app: App, ids: { su: number; editor: number; reader: number; parent: number; a: number; b: number; child: number; trash: number }) => Promise<void>) {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms");
  await app.init();
  await app.settings.core.url("https://example.test/");
  try {
    const su = Number(await app.db.table("usr").insert({ username: "su", active: true, superuser: true }));
    const editor = Number(await app.db.table("usr").insert({ username: "editor", active: true }));
    const reader = Number(await app.db.table("usr").insert({ username: "reader", active: true }));
    const ids = await runAs(app, su, "test", async () => {
      const root = await cms(app).node(1);
      const sys = await root.createChild({ name: "system", access: 0 });
      const trash = await sys.createChild({ name: "trash", access: 0 });
      await trash.changeUser(editor, 2);
      const parent = await root.createChild({ name: "site", access: 1 });
      await parent.changeUser(editor, 2);
      const a = await parent.createChild({ name: "a", access: 1 });
      await a.changeUser(reader, 1);
      await a.changeUser(editor, 2);
      const child = await a.createChild({ name: "child", access: 1 });
      const b = await parent.createChild({ name: "b", access: 1 });
      return { su, editor, reader, parent: parent.id, a: a.id, b: b.id, child: child.id, trash: trash.id };
    });
    await fn(app, ids);
  } finally {
    await new Promise((r) => setTimeout(r, 50));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
}

test("cms trash: remove moves to trash, strips read access on bough, and restore returns exact position", async () => {
  await withTree(async (app, { su, editor, reader, parent, a, b, child, trash }) => {
    await runAs(app, editor, "test", () => cms(app).node(a).then(nodeRemove));

    await runAs(app, su, "test", async () => {
      const nodeA = await cms(app).node(a);
      const nodeChild = await cms(app).node(child);
      assertEquals(await nodeA.in(await cms(app).node(trash)), true);
      assertEquals([Number(nodeA.vs.access), Number(nodeChild.vs.access)], [0, 0]);
      assertEquals(Number(await nodeA.settings.__deleted.from), parent);
      assertEquals(Number(await nodeA.settings.__deleted.before), b);
      assertEquals(String(await nodeA.settings.__deleted.by), "editor");
    });

    // Reader (< 2) lost access; editor (>= 2) kept access
    assertEquals(await runAs(app, reader, "test", async () => (await cms(app).node(a)).access()), 0);
    assertEquals(await runAs(app, editor, "test", async () => (await cms(app).node(a)).access()), 2);

    // Restore puts `a` back before `b` and clears __deleted
    await runAs(app, editor, "test", () => cms(app).node(a).then(nodeRestore));
    await runAs(app, su, "test", async () => {
      const nodeA = await cms(app).node(a);
      const order = [...(await (await cms(app).node(parent)).children({ type: "p" })).keys()];
      assertEquals(order, [a, b]);
      assertEquals(await nodeA.settings.__deleted.from, undefined);
    });
  });
});

test("cms trash: permanent delete requires admin (access 3); restore requires parent write access", async () => {
  await withTree(async (app, { su, editor, parent, a }) => {
    await runAs(app, editor, "test", () => cms(app).node(a).then(nodeRemove));

    // Editor (access 2) cannot permanently delete from trash
    await assertRejects(() => runAs(app, editor, "test", () => cms(app).node(a).then(nodeRemove)), AccessError);

    // Revoking write access on original parent blocks restore
    await runAs(app, su, "test", async () => { await (await cms(app).node(parent)).changeUser(editor, 1); });
    await assertRejects(() => runAs(app, editor, "test", () => cms(app).node(a).then(nodeRestore)), AccessError);

    // Superuser (access 3) permanently deletes the node
    await runAs(app, su, "test", () => cms(app).node(a).then(nodeRemove));
    assertEquals(await app.db.one`SELECT id FROM page WHERE id = ${a}`, undefined);
  });
});
