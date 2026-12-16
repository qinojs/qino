import { test } from "node:test";
import { App, Ctx, fs, requestStorage } from "@qino/qino";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { cms } from "../plugin.ts";

import type { Node } from "@qino/qino/cms";

test("translate: filters by namespace, the global one included", async () => {
  await using app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  await app.init();
  app.languages.setLangs("de,en");
  await app.db.query`DELETE FROM smalltext`;
  for (const [namespace, original] of [["", "Save"], ["shop", "Save"], ["shop", "Cart"], ["shop.x", "Cart"]]) {
    await app.db.table("smalltext").insert({ hash: original, namespace, original });
  }
  const ctx = await Ctx.create(app, new Request("http://test/?ns=shop"), { appUrl: "/" });
  await requestStorage.run(ctx, async () => {
    const node = { app } as Node;
    // the page's own texts are recorded in the global namespace meanwhile
    const found = async (vars?: Record<string, unknown>) =>
      [...String(await cms.node.parts.table(node, { ctx, vars })).matchAll(/data-hash="(Save|Cart)" data-ns="(.*?)"/g)].map((m) => `${m[2]}:${m[1]}`).sort();

    assertEquals(await found({ ns: "shop" }), ["shop:Cart", "shop:Save"]);
    assertEquals(await found({ ns: "" }), [":Save"]);
    assertEquals(await found({ ns: "shop", search: "Cart" }), ["shop:Cart"]);
    assertEquals((await found({ ns: "*" })).length, 4);
    assertEquals((await found({})).length, 4);
    assertEquals(await found(), ["shop:Cart", "shop:Save"]); // from the URL

    // the column says nothing new once a namespace is chosen
    for (const [ns, shown] of [["*", true], ["shop", false], ["", false]] as const) {
      const out = String(await cms.node.parts.table(node, { ctx, vars: { ns } }));
      assertEquals([out.includes("data-sort=namespace"), out.includes("class=-namespace")], [shown, shown]);
    }

    const out = String(await cms.node.render(node, { ctx }));
    assertStringIncludes(out, `<option value="shop" selected>shop</option>`);
    assertStringIncludes(out, `<option value="" >`);
    assertStringIncludes(out, `data-missing=2`);
  });
});

test("translate: bulk actions stay in the chosen namespace", async () => {
  await using app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  await app.init();
  await app.db.query`DELETE FROM smalltext`;
  for (const namespace of ["", "shop", "fin"]) await app.db.table("smalltext").insert({ hash: "Save", namespace, original: "Save", count: 3 });
  const ctx = await Ctx.create(app, new Request("http://test/"), { appUrl: "/" });
  await requestStorage.run(ctx, async () => {
    const api = (vars: Record<string, unknown>) => cms.node.api({ app, access: () => 2 } as unknown as Node, vars);
    const rows = async () => (await app.db.query`SELECT namespace, count FROM smalltext ORDER BY namespace`).map((r) => `${r.namespace}:${r.count}`);

    await api({ count_clean: 1, ns: "shop" });
    assertEquals(await rows(), [":3", "fin:3", "shop:0"]);
    await api({ delete_not_used: 1, ns: "fin" });
    assertEquals(await rows(), [":3", "fin:3", "shop:0"]);
    await api({ count_clean: 1, ns: "" });
    await api({ delete_not_used: 1, ns: "shop" });
    assertEquals(await rows(), [":0", "fin:3"]);
    await api({ count_clean: 1, ns: "*" });
    assertEquals(await rows(), [":0", "fin:0"]);
    await api({ delete_not_used: 1 });
    assertEquals(await rows(), []);
  });
});

test("translate: page by page, the missing first; English needs no translation", async () => {
  await using app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  await app.init();
  app.languages.setLangs("de,en");
  await app.db.query`DELETE FROM smalltext`;
  await app.db.query`DELETE FROM smalltext_lang`;
  for (let i = 0; i < 150; i++) await app.db.table("smalltext").insert({ hash: `h${i}`, namespace: "x", original: `Text ${i}` });
  for (let i = 0; i < 30; i++) await app.db.table("smalltext_lang").insert({ hash: `h${i}`, namespace: "x", lang: "de", text: "x" });
  const ctx = await Ctx.create(app, new Request("http://test/"), { appUrl: "/" });
  await requestStorage.run(ctx, async () => {
    const table = async (vars: Record<string, unknown>) => String(await cms.node.parts.table({ app } as Node, { ctx, vars }));
    const hashes = (out: string) => [...out.matchAll(/data-hash="(.*?)"/g)].map((m) => m[1]);
    const first = await table({ ns: "x" }), second = await table({ ns: "x", page: 2 });
    assertStringIncludes(first, "data-page=1 data-pages=2 data-total=150 data-missing=120");
    assertEquals(new Set([...hashes(first), ...hashes(second)]).size, 150);
    assertEquals(hashes(second).filter((h) => Number(h.slice(1)) < 30).length, 30);
    assertStringIncludes(await table({ ns: "x", page: 9 }), "data-page=2 data-pages=2"); // beyond the end: the last page
  });
});

test("translate: the counter shows only while a module counts", async () => {
  await using app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  await app.init();
  const ctx = await Ctx.create(app, new Request("http://test/"), { appUrl: "/" });
  await requestStorage.run(ctx, async () => {
    const node = { app, access: () => 2 } as unknown as Node;
    const shown = async () => String(await cms.node.parts.table(node, { ctx, vars: {} })).includes("data-sort=count");
    await cms.node.api(node, { toggle_counter: 1 });
    assertEquals(await shown(), false);
    app.languages.onUse = () => {};
    assertEquals(await shown(), true);
    await cms.node.api(node, { toggle_counter: 0 });
    assertEquals(await shown(), false);
  });
});

test("translate: from the English, only what is missing", async () => {
  await using app = new App({ db: "sqlite::memory:", dir: await fs.tempDir() + "/" });
  app.stores.add(import.meta.resolve("../../store.json")).add("ai");
  await app.init();
  app.languages.setLangs("de,en,fr");
  const provider = await app.db.table("ai_provider").insert({ name: "d", type: "deepl", endpoint: "http://ai.test" });
  const model = await app.db.table("ai_model").insert({ name: "deepl" });
  await app.db.table("ai_model_provider").insert({ model_id: model, provider_id: provider });
  await app.db.table("ai_model_capability").insert({ model_id: model, capability: "translate" });
  await app.db.table("smalltext").insert({ hash: "h", namespace: "x", original: "Save" });
  await app.db.table("smalltext_lang").insert({ hash: "h", namespace: "x", lang: "de", text: "Speichern" });

  const ctx = await Ctx.create(app, new Request("http://test/"), { appUrl: "/" });
  const asked: string[] = [], realFetch = globalThis.fetch;
  globalThis.fetch = ((_url: unknown, init: RequestInit) => {
    asked.push(String(init.body));
    return Promise.resolve(Response.json({ translations: [{ text: "enregistrer" }] }));
  }) as typeof fetch;
  try {
    const node = { app, access: () => 2 } as unknown as Node;
    assertEquals(await requestStorage.run(ctx, () => cms.node.api(node, { translate_untranslated: 1, ns: "x" })), { translated: 1 });
  } finally {
    globalThis.fetch = realFetch;
  }
  assertEquals(asked.length, 1);
  assertStringIncludes(asked[0], "Save");
  assertEquals(await app.db.col`SELECT text FROM smalltext_lang WHERE namespace = 'x' ORDER BY lang`, ["Speichern", "Enregistrer"]);
});
