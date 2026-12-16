import { test } from "node:test";
import { readdir } from "node:fs/promises";
import { AccessError, App, fs, invoke, runAs } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { invalidateStandards } from "@qino/qino/cms.accessRules";
import { assertEquals, assertRejects } from "@qino/qino/tests";

const root = new URL("../../../", import.meta.url);

test("every shipped backend module keeps itself from being inserted", async () => {
  const open = [];
  let count = 0;
  for (const store of await readdir(root, { withFileTypes: true })) {
    if (!store.isDirectory() || store.name.startsWith(".")) continue;
    for (const name of await readdir(new URL(store.name, root))) {
      if (!/^cms\.backend(\.|$)/.test(name)) continue;
      const { cms } = await import(new URL(`${store.name}/${name}/plugin.ts`, root).href);
      if (!cms?.node) continue;
      count++;
      if (!(cms.node.access < 3)) open.push(name);
    }
  }
  assertEquals(open, [], "add `access: 1` to cms.node of these modules");
  assertEquals(count > 100, true);
});

async function setup(...modules: string[]) {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms.cont.text").add("cms.cont.login").add("cms.backend.users");
  for (const name of modules) app.stores.add(import.meta.resolve("../../store.json")).add(name);
  await app.init();
  await app.settings.core.url("https://example.test/");
  const usr = async (superuser: boolean) => Number(await app.db.table("usr").insert({ username: `u${superuser}`, active: true, superuser }));
  const editor = await usr(false), su = await usr(true);
  const page = await runAs(app, su, "test", async () => {
    const page = await (await cms(app).node(1)).createChild({ access: 1 });
    await page.changeUser(editor, 3);
    return page;
  });
  const call = (who: number, method: string, path: string, input: Record<string, unknown> = {}): Promise<any> => // deno-lint-ignore no-explicit-any
    runAs(app, who, "test", () => invoke(app.apiTree, method, `cms/${path}`, { input }));
  const access = (who: number, id: number) => runAs(app, who, "test", async () => (await cms(app).node(id)).access());
  return { app, page, editor, su, call, access, close: async () => { await app.db.close(); await fs.remove(dir, { recursive: true }); } };
}

test("cms.node.access: a closed module keeps its level and can be copied, only superusers insert it", async () => {
  const { app, page, editor, su, call, access, close } = await setup();
  try {
    const insert = (who: number, module: string) => call(who, "POST", `node/${page.id}/contents`, { module });
    for (const module of ["cms.backend.users", "cms.cont.login"]) {
      await assertRejects(() => insert(editor, module));
      await assertRejects(() => call(editor, "PUT", `node/${page.id}/module`, { module }));
    }
    const users = await insert(su, "cms.backend.users"); // its settings decide who may log in as others
    assertEquals(await access(editor, users.id), 1);
    await assertRejects(() => call(editor, "PUT", `node/${users.id}/settings/allow_login_as`, { value: true }));
    const text = await insert(editor, "cms.cont.text"), login = await insert(su, "cms.cont.login");
    assertEquals([await access(editor, text.id), await access(editor, login.id), await access(su, login.id)], [3, 2, 3]);

    // Nodes are made from settings later, maybe by a superuser: naming a module needs the right to insert it.
    const put = (who: number, path: string, value: unknown) => call(who, "PUT", `node/${page.id}/settings${path}`, { value });
    const xml = (...names: string[]) => `<page>${names.map((name) => `<cont><cont module="${name}"/></cont>`).join("")}</page>`;
    await assertRejects(() => put(editor, "/childXML", xml("cms.cont.text", "cms.backend.users")), AccessError);
    await assertRejects(() => put(editor, "", { childXML: xml("cms.backend.users") }), AccessError);
    await assertRejects(() => put(editor, "/default module", "cms.backend.users"), AccessError);
    await put(editor, "/default module", "cms.cont.text");
    await put(editor, "/childXML", xml("cms.cont.text"));
    // what a superuser put there works for everybody, and stays when an editor changes the rest
    await put(su, "/childXML", xml("cms.cont.login"));
    await put(editor, "/childXML", xml("cms.cont.login", "cms.cont.text"));
    const { id } = await call(editor, "POST", `node/${page.id}/children`, { title: "Sub" });
    const made = await runAs(app, su, "test", async () =>
      [...(await (await cms(app).node(Number(id))).bough({ type: "c" })).values()].map((n) => n.vs.module));
    assertEquals(["cms.cont.login", "cms.cont.text"].every((name) => made.includes(name)), true);

    const copy = await call(editor, "POST", `node/${login.id}/copy`);
    assertEquals(await access(editor, Number(copy.id)), 2);

    const offered = async (who: number) => (await call(who, "GET", "modules")).map((m: { name: string }) => m.name).includes("cms.cont.login");
    assertEquals([await offered(editor), await offered(su)], [false, true]);
  } finally { await close(); }
});

test("cms.accessRules overrides the module's own level, up and down", async () => {
  const { app, page, editor, su, call, access, close } = await setup("cms.accessRules");
  try {
    const grp = Number(await app.db.table("grp").insert({ name: "editors" })); // without a cap it has no say yet
    await app.db.table("usr_grp").insert({ usr_id: editor, grp_id: grp });
    const login = await call(su, "POST", `node/${page.id}/contents`, { module: "cms.cont.login" });
    const standard = async (value: number | null) => {
      await app.db.exec`UPDATE module SET cms_access = ${value} WHERE name = ${"cms.cont.login"}`;
      invalidateStandards(app);
      return access(editor, login.id);
    };
    assertEquals(await standard(null), 2); // the module's own
    assertEquals(await standard(3), 3);
    assertEquals(await standard(1), 1);
    assertEquals(await standard(0), 0);
    await standard(null);

    await app.db.exec`UPDATE grp SET cms_access = 3 WHERE id = ${grp}`;
    assertEquals(await access(editor, login.id), 2);
    await app.db.table("cms_module_access_grp").insert({ module: "cms.cont.login", grp_id: grp, access: 3 });
    assertEquals(await access(editor, login.id), 3);
    await call(editor, "POST", `node/${page.id}/contents`, { module: "cms.cont.login" });

    await app.db.exec`UPDATE grp SET cms_access = 1 WHERE id = ${grp}`; // the group's cap wins
    assertEquals(await access(editor, login.id), 1);
    // switched off for the group, it still sees what a guest sees
    await app.db.exec`UPDATE grp SET cms_access = 3 WHERE id = ${grp}`;
    await app.db.exec`UPDATE cms_module_access_grp SET access = 0 WHERE grp_id = ${grp}`;
    assertEquals(await access(editor, login.id), 1);
  } finally { await close(); }
});
