import { test } from "node:test";
import { App, Ctx, fs, requestStorage, runAs } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { assertEquals } from "@qino/qino/tests";

import api from "../nodeApi.ts";

test("cms.cont.table: the title is the caption, the first row can head the columns", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms").add("cms.cont.table");
  await app.init();
  try {
    const root = await cms(app).node(1);
    const page = await root.createChild({ access: 1, online_start: 0 });
    const table = await page.createCont({ module: "cms.cont.table", settings: { cols: 2, rows: 2, width_1: "40%" } });
    const ctx = await Ctx.create(app, new Request("http://qino.test/"), { appUrl: "/" });
    ctx.sess = await app.sessions.load();
    ctx.lang = app.languages.def;
    const render = () => requestStorage.run(ctx, async () => String(await table.htmlRaw()));
    await requestStorage.run(ctx, async () => {
      for (const [name, value] of [["0_0", "Name"], ["0_1", "Price"], ["1_0", "Tea"], ["1_1", "3.50"]])
        await table.text(name, ctx.lang, value);
    });

    const plain = await render();
    assertEquals([plain.includes("<caption>"), plain.includes("<th")], [false, false], plain);

    await requestStorage.run(ctx, async () => {
      await table.title(ctx.lang, "Prices & more");
      await table.settings.header(true);
    });
    const headed = await render();
    assertEquals(headed.includes("<caption>Prices &amp; more</caption>"), true, headed);
    assertEquals(/<thead>\s*<tr>\s*<th scope=col style="width:40%">Name\s*<th scope=col>Price/.test(headed), true, headed);
    assertEquals(/<tbody>\s*<tr>\s*<td style="width:40%">Tea\s*<td>3.50/.test(headed), true, headed);
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});

test("cms.cont.table: rows go and come where they are shown, bottom-up too", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms").add("cms.cont.table");
  await app.init();
  try {
    const admin = Number(await app.db.table("usr").insert({ username: "admin", active: true, superuser: true }));
    const page = await (await cms(app).node(1)).createChild({ access: 1, online_start: 0 });
    await app.settings.core.url("http://qino.test/");
    const lang = app.languages.def;
    await runAs(app, admin, "test", async () => {
      for (const direction of [false, true]) {
        const table = await page.createCont({ module: "cms.cont.table", settings: { direction } }); // unset size: 2 × 2
        const shown = async () => [...String(await table.htmlRaw()).matchAll(/<tr>\n((?: +<td.*\n)+)/g)]
          .map(([, row]) => [...row.matchAll(/<td[^>]*>(.*)/g)].map(([, text]) => text).join("|"));
        const act = async (vars: Record<string, unknown>) => { await api(table, vars); return shown(); };
        for (const name of ["0_0", "0_1", "1_0", "1_1"]) await table.text(name, lang, name);
        const [first, last] = await shown();
        assertEquals(await act({ do: "rowAddAfter", row: 0 }), [first, "|", last]);
        assertEquals(await act({ do: "rowRem", row: 0 }), ["|", last]);
        const [left, right] = last.split("|");
        assertEquals((await act({ do: "colAddRight", col: 0 }))[1], `${left}||${right}`);
        assertEquals((await act({ do: "colRem", col: 0 }))[1], `|${right}`);
        // the last row leaves no text behind, and one row always stays
        assertEquals(await act({ do: "rowRem", row: 1 }), ["|"]);
        assertEquals(await act({ do: "rowAddAfter", row: 0 }), ["|", "|"]);
        assertEquals((await act({ do: "rowRem", row: 0 }), await act({ do: "rowRem", row: 0 })), ["|"]);
      }
      // at the maximum nothing is pushed out of the table
      const full = await page.createCont({ module: "cms.cont.table", settings: { cols: 15, rows: 1 } });
      await full.text("0_14", lang, "last");
      await api(full, { do: "colAddRight", col: 0 });
      assertEquals([full.settings.cols(), await (await full.text("0_14", lang)).get()], [15, "last"]);
    });
  } finally {
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});
