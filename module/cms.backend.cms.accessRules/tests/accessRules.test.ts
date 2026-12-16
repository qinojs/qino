import { test } from "node:test";
import { App, fs, runAs } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { assertEquals } from "@qino/qino/tests";

test("cms.backend.cms.accessRules: only superusers raise a module above its own level", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  const store = app.stores.add(import.meta.resolve("../../store.json"));
  store.add("cms.cont.text").add("cms.cont.dbtable").add("cms.backend.cms.accessRules");
  await app.init();
  await app.settings.core.url("https://example.test/");
  await app.settings.core.langs("en, de");
  try {
    const usr = async (superuser: boolean) => Number(await app.db.table("usr").insert({ username: `u${superuser}`, active: true, superuser }));
    const admin = await usr(false), su = await usr(true);
    const grp = Number(await app.db.table("grp").insert({ name: "admins", cms_access: 3 }));
    await app.db.table("usr_grp").insert({ usr_id: admin, grp_id: grp });
    const panel = (await cms(app).nodeByModule("cms.backend.cms.accessRules"))!;
    await runAs(app, su, "test", () => panel.changeUser(admin, 1));

    const post = (who: number, vars: Record<string, unknown>) => runAs(app, who, "test", async () => String(await panel.html(vars)));
    const standard = async (module: string) => await app.db.one`SELECT cms_access FROM module WHERE name = ${module}`;
    const override = async (module: string) =>
      await app.db.one`SELECT access FROM cms_module_access_grp WHERE module = ${module} AND grp_id = ${grp}`;
    const both = ["cms.cont.dbtable", "cms.cont.text"], modules = both.join(",");

    for (const who of [admin, su]) {
      const own = who === su ? 3 : 1; // dbtable sets 1, text nothing
      await post(who, { set_standard: 1, module: "cms.cont.dbtable", access: 3 });
      await post(who, { set_override: 1, module: "cms.cont.dbtable", grp, access: 3 });
      assertEquals([await standard("cms.cont.dbtable"), await override("cms.cont.dbtable")], [own, own]);
      await post(who, { bulk_standard: 1, modules, access: 2 });
      await post(who, { bulk_override: 1, modules, grp, access: 3 });
      assertEquals(await Promise.all(both.map(standard)), [Math.min(2, own), 2]);
      assertEquals(await Promise.all(both.map(override)), [own, 3]);
      assertEquals((await post(who, {})).includes(`data-name="cms.cont.dbtable" data-max="${own}"`), true);
    }

    const german = await runAs(app, su, "test", () => app.t.with({ lang: "de" }, async () => String(await panel.html())));
    assertEquals(german.includes("gesperrt"), true);
    await post(su, { set_standard: 1, module: "cms.cont.text", access: "" });
    assertEquals((await post(su, {})).includes("(insertable)"), true); // no rule, and the module sets nothing

    // what a superuser raised, others may lower or remove
    await post(admin, { set_standard: 1, module: "cms.cont.dbtable", access: 0 });
    await post(admin, { set_override: 1, module: "cms.cont.dbtable", grp, access: "" });
    assertEquals([await standard("cms.cont.dbtable"), await override("cms.cont.dbtable") ?? null], [0, null]);
  } finally {
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});
