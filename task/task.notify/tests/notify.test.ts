import { test } from "node:test";
import { App, fs } from "@qino/qino";
import { add, EDIT, grant, set } from "@qino/qino/task";
import { assertEquals } from "@qino/qino/tests";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("told of what someone else hands over or has done, not of one's own doing", async () => {
  const dir = await fs.tempDir() + "/";
  const app = new App({ db: "sqlite::memory:", dir });
  app.stores.add(new URL("../../../module/store.json", import.meta.url));
  const store = app.stores.add(new URL("../../store.json", import.meta.url));
  try {
    await app.init();
    await store.install("task.notify");
    await app.settings["task.notify"].url("https://site.test/tasks");
    const sent: { title: string; text: string }[] = [];
    const channel = { // it reaches user 7 only
      name: "telegram", label: "T",
      reach: (_: App, usrId: number) => Promise.resolve(usrId === 7 ? 1 : 0),
      recipients: (_: App, to: { usr: number }) => Promise.resolve([{ usrId: to.usr, address: "x" }]),
      deliver: (_: App, rows: unknown[], msg: { title: string; text: string }) => (sent.push(msg), Promise.resolve(rows.length)),
    };
    const linked = app.modules.linked.bind(app.modules);
    app.modules.linked = (() => [...linked(), { plugin: { messagingChannel: channel } }]) as never;
    for (const id of [7, 8]) {
      await app.db.table("usr").insert({ id, username: `u${id}`, active: true });
      await app.db.table("usr_grp").insert({ usr_id: id, grp_id: 3 });
    }
    const top = (await add(app, 7, { title: "top" }))!;
    await grant(app, 7, top, 3, EDIT);
    await set(app, 7, top, { usr_id: 8 }); // 8 is not reached
    const ask = (await add(app, 8, { title: "Which colour?", parent_id: top }))!;
    await set(app, 8, ask, { description: "<p>Red or <b>blue</b>?</p>", usr_id: 7 });
    await wait(200);
    await set(app, 7, ask, { done: true });
    const colour = (await add(app, 7, { title: "Which font?", parent_id: top, ask: {} }))!;
    await set(app, 8, colour, { answer: "Inter", done: true });
    await wait(200);
    await set(app, 8, top, { done: true });
    await wait(200);
    assertEquals(sent.map(({ title }) => title), ["For you: Which colour?", "Done: Which font?", "Done: top"]);
    assertEquals(sent[1].text.includes("Inter"), true);
    const { text } = sent[0];
    assertEquals([text.includes("From u8"), text.includes("Red or blue?"), text.includes(`https://site.test/tasks#task=${ask}`)], [true, true, true]);
  } finally {
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
});
