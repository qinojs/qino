import { test } from "node:test";
import { App, fs, invoke, Output, requestStorage } from "@qino/qino";
import { cms } from "@qino/qino/cms";
import { assert, assertEquals, assertRejects, testContext } from "@qino/qino/tests";

import { api } from "../plugin.ts";

import type { ApiTree } from "@qino/qino";

type Message = { type: string; [key: string]: unknown };

const QUIET_MS = 100;

/** Reads the messages of an open stream; `next` resolves undefined if none comes. */
function listen(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader(), decoder = new TextDecoder();
  const got: Message[] = [];
  let buffer = "";
  (async () => {
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      buffer += decoder.decode(r.value, { stream: true });
      const events = buffer.split("\n\n");
      buffer = events.pop()!;
      for (const event of events) if (event.includes("data: ")) got.push(JSON.parse(event.split("data: ")[1]));
    }
  })();
  return {
    close: () => reader.cancel(),
    /** `ms`: how long to wait; short where nothing is expected. */
    async next(type: string, ms = 1000) {
      for (let i = 0; i < ms / 10; i++) {
        const at = got.findIndex((message) => message.type === type);
        if (at >= 0) return got.splice(at, 1)[0];
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    },
  };
}

test("cms.collaborate: editors of a page see each other and each other's texts", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(import.meta.resolve("../../store.json")).add("cms.collaborate").add("cms.cont.text");
  await app.init();
  try {
    const user = (name: string) => app.db.table("usr").insert({ active: true, username: name, given_name: name, superuser: false }).then(Number);
    const [ada, ben, eve] = [await user("Ada"), await user("Ben"), await user("Eve")];
    const as = async <T>(userId: number, fn: () => T | Promise<T>, init: { url?: string; method?: string; headers?: Record<string, string> } = {}) =>
      requestStorage.run(await testContext({ url: "https://site.test/", app, userId, set: { app }, ...init }), fn) as Promise<T>;
    const root = await as(ada, () => cms(app).node(1));
    const page = await as(ada, () => root.createChild({ access: 0 }));
    const text = await as(ada, async () => {
      for (const id of [ada, ben]) await page.changeUser(id, 2);
      await page.changeUser(eve, 1);
      await page.text("main", "en", "one");
      return page.text("main");
    });
    const start = Date.now() + 1000;
    const open = (userId: number, client: string, since = start, node = page.id) => as(userId, async () => {
      const output = await invoke(api, "GET", `/node/${node}/stream`, { client, since }).then(() => null, (e) => e);
      if (!(output instanceof Output)) throw output;
      return listen(output.body as ReadableStream<Uint8Array>);
    });
    const names = (message?: Message) => (message?.people as { name: string; text: number }[])?.map((p) => [p.name, p.text]);

    const a = await open(ada, "a");
    assertEquals(names(await a.next("people")), [["Ada", 0]]);
    let b = await open(ben, "b");
    assertEquals(names(await a.next("people")), [["Ada", 0], ["Ben", 0]]);
    await b.next("people");

    // reading is not enough, and nobody speaks for somebody else
    await assertRejects(() => open(eve, "e"));
    await assertRejects(() => as(eve, () => invoke(api, "PUT", "/editing", { client: "b", text: text.id, lang: "en" })));
    await assertRejects(() => open(ada, "b"));

    await as(ben, () => invoke(api, "PUT", "/editing", { client: "b", text: text.id, lang: "en" }));
    assertEquals(names(await a.next("people")), [["Ada", 0], ["Ben", text.id]]);

    // a text can stand on other pages: they hear who edits it, and where, unless they may not edit it
    const other = await as(ada, () => root.createChild({ access: 0 }));
    await as(ada, async () => { await other.changeUser(ada, 2); await other.changeUser(eve, 2); });
    const [adaThere, eveThere] = [await open(ada, "o", start, other.id), await open(eve, "x", start, other.id)];
    const editor = async (stream: typeof a, ms?: number) => { const m = await stream.next("elsewhere", ms); return m && [m.client, m.name, m.text]; };
    assertEquals([await editor(adaThere), await editor(eveThere, QUIET_MS)], [["b", "Ben", text.id], undefined]);
    await as(ben, () => invoke(api, "PUT", "/editing", { client: "b", text: 0, lang: "" }));
    assertEquals([await editor(adaThere), await a.next("elsewhere", QUIET_MS)], [["b", undefined, 0], undefined]);
    await a.next("people");
    await as(ben, () => invoke(api, "PUT", "/editing", { client: "b", text: text.id, lang: "en" }));
    await a.next("people");
    // a reconnect starts without a text, also for the other pages
    await adaThere.next("elsewhere");
    const reopened = await open(ben, "b");
    assertEquals(await editor(adaThere), ["b", undefined, 0]);
    await as(ben, () => invoke(api, "PUT", "/editing", { client: "b", text: text.id, lang: "en" }));
    for (let i = 0; i < 3; i++) await a.next("people");
    b = reopened;
    await b.next("people");
    await Promise.all([adaThere.close(), eveThere.close()]);

    // a message reaches everyone on the page, whoever comes later too, and only who is there can write
    const say = (userId: number, client: string, value: string) => as(userId, () => invoke(api, "POST", "/message", { client, value, text: text.id, lang: "en" }));
    await say(ben, "b", " Busy? ");
    await say(ben, "b", "  ");
    await assertRejects(() => say(eve, "b", "me"));
    const said = async (stream: typeof a, ms?: number) => ((await stream.next("messages", ms))?.messages as Message[])?.map((m) => [m.name, m.value, m.text, m.mine]);
    assertEquals([await said(a), await said(b), await said(a, QUIET_MS)], [[["Ben", "Busy?", text.id, false]], [["Ben", "Busy?", text.id, true]], undefined]);
    const later = await open(ada, "l");
    assertEquals(await said(later), [["Ben", "Busy?", text.id, false]]);
    await later.close();
    await a.next("people");
    await a.next("people");

    // an editor's own save carries its page, in the order of the writes, and as clean as the page shows it
    const save = (userId: number, value: string, header: string) => as(userId, () => invoke(app.apiTree as ApiTree, "PUT", `/cms/txt/${text.id}`, { value, lang: "en" }),
      { url: `https://site.test/api/cms/txt/${text.id}`, method: "PUT", headers: { "x-qino-collaborate": header } });
    await save(ben, "one <script>alert(1)</script>two", "b;5");
    const first = await a.next("text");
    assertEquals([first?.id, first?.lang, first?.value, first?.by, first?.seen, first?.name], [text.id, "en", "one two", "b", 5, "Ben"]);
    await save(ada, "three", "b;9"); // not Ada's page
    const second = await a.next("text");
    assertEquals([second?.value, second?.by, second?.name], ["three", undefined, "Ada"]);
    assert(Number(second?.seq) > Number(first?.seq));

    // back after a break: only what was missed, or word that too much was
    b.close();
    assertEquals(names(await a.next("people")), [["Ada", 0]]);
    const again = await open(ben, "b", Number(first?.seq));
    assertEquals([(await again.next("text"))?.value, await again.next("text", QUIET_MS)], ["three", undefined]);
    const late = await open(ben, "c", 1);
    assertEquals((await late.next("stale"))?.type, "stale");

    // blocks: the others are told which to render, the page it comes from is not, nor does rendering tell
    const patch = (fn: () => unknown, method = "PATCH") => as(ada, async () => { await fn(); }, { method, headers: { "x-qino-collaborate": "a;1" } });
    let block = 0;
    await patch(async () => { block = (await page.createCont({ module: "cms.cont.text" })).id; });
    const added = await again.next("node");
    assertEquals([added?.id, added?.parent, added?.moved], [block, page.id, true]);
    while (await again.next("node", QUIET_MS));
    await patch(async () => (await cms(app).node(block)).set("visible", 0));
    const hidden = await again.next("node");
    assertEquals([hidden?.id, hidden?.moved], [block, false]);
    await patch(async () => (await cms(app).node(block)).set("visible", 1), "GET");
    assertEquals([await again.next("node", QUIET_MS), await a.next("node", QUIET_MS)], [undefined, undefined]);
    // a file in a placeholder is replaced without touching its link to the block
    await patch(async () => (await cms(app).node(block)).file("image"));
    while (await again.next("node", QUIET_MS));
    await patch(async () => (await (await cms(app).node(block)).file("image")).replaceBy("data:text/plain,hello"));
    assertEquals((await again.next("node"))?.id, block);
    while (await again.next("node", QUIET_MS));
    await patch(() => page.removeChild(block));
    let gone = await again.next("node"); // first its files
    while (gone && !gone.moved) gone = await again.next("node");
    assertEquals(gone?.id, block);

    // a rolled back write never happened
    await as(ada, () => app.db.transaction(async () => {
      await page.text("main", "en", "never");
      throw new Error("no");
    })).catch(() => {});
    assertEquals(await late.next("text", QUIET_MS), undefined);

    // who loses access hears nothing more
    await as(ada, () => page.changeUser(ben, 1));
    await as(ada, () => page.text("main", "en", "secret"));
    assertEquals((await a.next("text"))?.value, "secret");
    assertEquals(await late.next("text", QUIET_MS), undefined);
    await Promise.all([a.close(), again.close(), late.close()]);
  } finally {
    for (const mod of app.modules.linked().toReversed()) if (mod.name !== "core") app.modules.unlink(mod.name);
    await new Promise((resolve) => setTimeout(resolve, 100));
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});
