import { test } from "node:test";
import { App, fs } from "@qino/qino";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";
import { add, depend, EDIT, grant, set } from "@qino/qino/task";

import { cms } from "../plugin.ts";

async function withApp(fn: (app: App) => Promise<void>) {
  const dir = await fs.tempDir();
  const app = new App({ db: "sqlite::memory:", dir: dir + "/" });
  app.stores.add(new URL("../../../module/store.json", import.meta.url));
  const store = app.stores.add(new URL("../../store.json", import.meta.url));
  try {
    await app.init();
    await store.install("task");
    await fn(app);
  } finally {
    await app.db.close();
    await fs.remove(dir, { recursive: true });
  }
}

const settings = (closed = {}) => ({ "cms.cont.my.tasks": { closed: () => closed } });
const render = async (app: App, userId: number, vars?: Record<string, unknown>, task = 0, closed = {}) => {
  const ctx = { lang: "en", userId, settings: settings(closed), res: { headers: new Headers(), html: { importMap: new Map([["@u2/", ""]]), styles: new Set(), scripts: new Set() } } };
  const node = { app, settings: { task: () => task } };
  return String(await cms.node.render(node as never, { ctx, vars } as never));
};

test("a priority as marks before the title, named on hover; the estimate as a duration", () => withApp(async (app) => {
  const id = (await add(app, 7, { title: "urgent" }))!;
  await set(app, 7, id, { priority: 60, estimate: 45 });
  await add(app, 7, { title: "plain" });
  const out = await render(app, 7);
  assertStringIncludes(out, `data-field=priority title="Priority: Medium" aria-label="Priority: Medium">!!</button>`);
  assertEquals(out.split(`class="u2-unstyle -priority"`).length - 1, 1);
  assertStringIncludes(out, `<time datetime=PT45M>45 min</time>`);
}));

test("a visitor is asked to sign in", () => withApp(async (app) => {
  assertStringIncludes(await render(app, 0), "Please sign in to see your tasks.");
}));

test("the tasks one sees, as a tree; shared ones marked, with who is responsible", () => withApp(async (app) => {
  const other = Number(await app.db.table("usr").insert({ username: "ada", given_name: "Ada", family_name: "Lovelace" }));
  const grp = Number(await app.db.table("grp").insert({ name: "Team <A>" }));
  await app.db.table("usr_grp").insert({ usr_id: 7, grp_id: grp });
  await app.db.table("usr_grp").insert({ usr_id: other, grp_id: grp });
  const top = (await add(app, other, { title: "<b>top</b>", due: "2026-12-24T10:00" }))!;
  await add(app, other, { title: "step", parent_id: top });
  await add(app, 7, { title: "mine" });
  await grant(app, other, top, grp, EDIT);

  const out = await render(app, 7);
  assertStringIncludes(out, `>&lt;b&gt;top&lt;/b&gt;</textarea>`);
  // the list a part, to show anew on its own
  const ctx = { lang: "en", userId: 7, settings: settings(), res: { headers: new Headers() } };
  assertStringIncludes(out, `<div cms-part=list>`);
  assertStringIncludes(String(await cms.node.parts.list({ app, settings: { task: () => 0 } } as never, { ctx } as never)), `>&lt;b&gt;top&lt;/b&gt;</textarea>`);
  assertStringIncludes(out, `value="2026-12-24"`);
  assertStringIncludes(out, "Ada Lovelace");
  assertStringIncludes(out, "Team &lt;A&gt;");
  assertEquals(out.match(/class="u2-unstyle -shared"/g)?.length, 1);
  assertEquals(out.match(/-shared -through/g)?.length, 1); // the step, shared with its task
  // the step stands in a list of its own, below its task
  assertEquals(/>&lt;b&gt;top[\s\S]*?<ul>\s*<li data-id=\d+ data-repeat="">[\s\S]*?>step</.test(out), true);
  assertEquals((await render(app, other)).includes("mine"), false);
}));

test("the first open step below a task shows who is at it, if that is someone else", () => withApp(async (app) => {
  const other = Number(await app.db.table("usr").insert({ username: "claude" })), grp = Number(await app.db.table("grp").insert({ name: "Agents" }));
  for (const usr_id of [7, other]) await app.db.table("usr_grp").insert({ usr_id, grp_id: grp });
  const top = (await add(app, 7, { title: "top" }))!;
  await grant(app, 7, top, grp, EDIT);
  const [first] = [await add(app, other, { title: "first", parent_id: top }), await add(app, other, { title: "second", parent_id: top })];
  const at = async () => /<textarea[^>]*>(\w+)<\/textarea>(?:(?!<textarea)[\s\S])*?-who -next/.exec(await render(app, 7))?.[1];
  assertEquals(await at(), "first");
  await set(app, other, first!, { done: true });
  assertEquals(await at(), "second");
}));

test("folded in, a task still tells which step someone else is at, however deep", () => withApp(async (app) => {
  const other = Number(await app.db.table("usr").insert({ username: "claude" })), grp = Number(await app.db.table("grp").insert({ name: "Agents" }));
  for (const usr_id of [7, other]) await app.db.table("usr_grp").insert({ usr_id, grp_id: grp });
  const top = (await add(app, 7, { title: "top" }))!;
  await grant(app, 7, top, grp, EDIT);
  const step = (await add(app, other, { title: "step", parent_id: top }))!;
  await add(app, other, { title: "<deep>", parent_id: step });
  const out = await render(app, 7, {}, 0, { [top]: 1 });
  assertStringIncludes(out, `data-id=${top} data-repeat="" class="-closed">`);
  assertEquals(out.match(/aria-expanded=false title="Tasks below"/g)?.length, 1); // the step below it is not
  assertEquals(out.match(/<output class=-at [^>]*><small>claude: &lt;deep&gt; <u2-time [^>]*>[^<]*<\/u2-time><\/small>/g)?.length, 2);
  assertEquals((await render(app, other)).includes("<output"), false); // one's own step
}));

test("nothing to do, and no sharing without a group", () => withApp(async (app) => {
  assertStringIncludes(await render(app, 7), "Nothing to do.");
  await add(app, 7, { title: "alone" });
  const out = await render(app, 7);
  assertStringIncludes(out, "<template class=-groups></template>");
  assertStringIncludes(out, "data-act=add");
  assertStringIncludes(out, "data-act=edit");
}));

test("done tasks only on demand, ticked and struck through, below their open siblings", () => withApp(async (app) => {
  const top = (await add(app, 7, { title: "top" }))!;
  const gone = (await add(app, 7, { title: "gone", parent_id: top }))!;
  await add(app, 7, { title: "open", parent_id: top });
  await set(app, 7, gone, { done: true });
  // just done, it still shows for a moment, marked, for others to see it too
  assertStringIncludes(await render(app, 7), `data-id=${gone} data-repeat="" class="-leaving" style="--age:`);
  await app.db.exec`UPDATE task SET done = done - 60 WHERE done > 0`;
  assertEquals((await render(app, 7)).includes("gone"), false);
  const out = await render(app, 7, { done: true });
  assertStringIncludes(out, `data-id=${gone} data-repeat="" class="-done">`);
  assertEquals(/>open<[\s\S]*>gone</.test(out), true);
  assertStringIncludes(out, "data-done");
}));

test("a repeating task shows an icon, how often in its title, a rule of its own as written", () => withApp(async (app) => {
  await set(app, 7, (await add(app, 7, { title: "weekly" }))!, { repeat: "FREQ=WEEKLY" });
  await set(app, 7, (await add(app, 7, { title: "mondays" }))!, { repeat: "FREQ=WEEKLY;BYDAY=MO" });
  const out = await render(app, 7);
  assertStringIncludes(out, `title="Weekly" aria-label="Weekly"><u2-ico icon=repeat>`);
  assertStringIncludes(out, `title="FREQ=WEEKLY;BYDAY=MO"`);
}));

test("a task with tasks below shows how many of them are done, at any depth", () => withApp(async (app) => {
  const top = (await add(app, 7, { title: "top" }))!;
  const sub = (await add(app, 7, { title: "sub", parent_id: top }))!;
  await set(app, 7, (await add(app, 7, { title: "subsub", parent_id: sub }))!, { done: true });
  await add(app, 7, { title: "beside", parent_id: top });
  const out = await render(app, 7);
  assertStringIncludes(out, `<progress class=-progress value=1 max=3 title="1 of 3 done"></progress>`);
  assertStringIncludes(out, `value=1 max=1 title="1 of 1 done"`);
  assertEquals(out.match(/-progress/g)?.length, 2);
}));

test("a description waits for the details, read there; the row only shows there is one, as text", () => withApp(async (app) => {
  const id = (await add(app, 7, { title: "noted" }))!;
  await set(app, 7, id, { description: `<p>call <b>Ada</b></p><script>alert(1)</script><img src=x onerror=alert(1)>` });
  await add(app, 7, { title: "bare" });
  const out = await render(app, 7);
  assertEquals(out.match(/icon=notes/g)?.length, 1);
  assertStringIncludes(out, `title="call Ada" aria-label="Description"`);
  assertEquals(/<b>|<script>|onerror/.test(out), false);
}));

test("a past date is overdue, one after the task above is late; done ones and the rest stay plain", () => withApp(async (app) => {
  const top = (await add(app, 7, { title: "top", due: "2999-06-01" }))!;
  await add(app, 7, { title: "late", parent_id: top, due: "2999-07-01" });
  const mid = (await add(app, 7, { title: "mid", parent_id: top }))!;
  await add(app, 7, { title: "late too", parent_id: mid, due: "2999-06-02" }); // the nearest above with a date
  await add(app, 7, { title: "fine", parent_id: top, due: "2999-05-01" });
  await set(app, 7, (await add(app, 7, { title: "gone", due: "2000-01-01" }))!, { done: true });
  await add(app, 7, { title: "past", due: "2000-01-01" });
  const out = await render(app, 7, { done: true });
  assertEquals(out.match(/class="-due -late" title="Due after the task above"/g)?.length, 2);
  assertEquals(out.match(/class="-due -overdue" title="Overdue"/g)?.length, 1);
  assertStringIncludes(out, `<input class="-due" type=date value="2999-05-01"`);
}));

test("a due with a time is edited as the wall time in its zone", () => withApp(async (app) => {
  await add(app, 7, { title: "call", due: "2999-12-10T14:00+01:00[Europe/Zurich]" });
  await add(app, 7, { title: "utc", due: "2999-12-10T13:00Z" });
  const out = await render(app, 7);
  assertStringIncludes(out, `type=datetime-local value="2999-12-10T14:00" data-zone="Europe/Zurich"`);
  assertStringIncludes(out, `type=datetime-local value="2999-12-10T13:00" data-zone="UTC"`);
}));

test("set to a task, only the tasks below it, under its title; who may not see it sees nothing", () => withApp(async (app) => {
  const top = (await add(app, 7, { title: "fair", due: "2999-03-10" }))!;
  const step = (await add(app, 7, { title: "flyer", parent_id: top, due: "2999-03-20" }))!;
  await add(app, 7, { title: "print", parent_id: step });
  await set(app, 7, (await add(app, 7, { title: "plan", parent_id: top }))!, { done: true });
  await add(app, 7, { title: "elsewhere" });
  await app.db.exec`UPDATE task SET done = done - 60 WHERE done > 0`; // a while ago
  const out = await render(app, 7, {}, top);
  assertStringIncludes(out, "data-root=" + top);
  assertStringIncludes(out, `<h2 class=-head>fair <small title="1 of 3 done">1 / 3</small></h2>`);
  assertEquals(["flyer", "print"].every((title) => out.includes(`>${title}</textarea>`)), true);
  assertEquals(/>(fair|elsewhere|plan)<\/textarea>/.test(out), false);
  assertStringIncludes(out, `class="-due -late"`); // after the fair, though the fair has no row
  const other = await render(app, 8, {}, top);
  assertStringIncludes(other, "Nothing to do.");
  assertEquals(other.includes("class=-new"), false);
}));

test("who came by a link sees what is for them and what it is about, not how the work is organised", () => withApp(async (app) => {
  const ada = Number(await app.db.table("usr").insert({ username: "ada", given_name: "Ada" }));
  const guest = Number(await app.db.table("usr").insert({ username: "guest", given_name: "Bob" }));
  const grp = Number(await app.db.table("grp").insert({ name: "Team" }));
  for (const usr_id of [ada, guest]) await app.db.table("usr_grp").insert({ usr_id, grp_id: grp });
  const top = (await add(app, ada, { title: "Site" }))!, ask = (await add(app, ada, { title: "Which <colour>?", parent_id: top, due: "2026-12-24" }))!;
  await grant(app, ada, top, grp, EDIT);
  await set(app, ada, ask, { description: "<p>For the head</p>", estimate: 45, priority: 100 });
  assertStringIncludes(await render(app, guest, { guest: true }, top), "Nothing waits for you");

  await set(app, ada, ask, { usr_id: guest });
  const out = await render(app, guest, { guest: true }, top);
  for (const text of ["Hello Bob.", "waits for you: open it", "<mark>For you</mark>", "Which &lt;colour&gt;?</button>", ">For the head</p>", "by Dec 24", "0 of 1 done"]) assertStringIncludes(out, text);
  for (const text of ["-estimate", "-priority", "-shared", "data-act=add", "u2-time", "<textarea"]) assertEquals(out.includes(text), false, text);
}));

test("a blocked task is quieter and says what for, until that is done", () => withApp(async (app) => {
  const id = (await add(app, 7, { title: "build" }))!, other = (await add(app, 7, { title: "<answer>" }))!;
  assertEquals((await render(app, 7)).includes("-blocked"), false);
  await depend(app, 7, id, other);
  const out = await render(app, 7);
  assertStringIncludes(out, `<li data-id=${id} data-repeat="" class="-blocked">`);
  assertStringIncludes(out, `title="waiting for:\n&quot;&lt;answer&gt;&quot;"`);
  const second = (await add(app, 7, { title: "second" }))!;
  await depend(app, 7, id, second);
  assertStringIncludes(await render(app, 7), `title="waiting for:\n&quot;&lt;answer&gt;&quot;\n&quot;second&quot;"`);
  assertEquals((await render(app, 7, { guest: true })).includes("-blocked"), false);
  for (const t of [other, second]) await set(app, 7, t, { done: true });
  assertEquals((await render(app, 7)).includes("-blocked"), false);
}));

test("a question tells its checkbox what there is to answer, until it is done", () => withApp(async (app) => {
  const id = (await add(app, 7, { title: "When?", ask: { examples: ["<now>"] } }))!;
  assertStringIncludes(await render(app, 7), ` data-ask="{&quot;examples&quot;:[&quot;&lt;now&gt;&quot;]}">`);
  await set(app, 7, id, { answer: "later", done: true });
  assertEquals((await render(app, 7)).includes("data-ask"), false);
}));

test("a task to start later is quieter and says from when, in place of its due", () => withApp(async (app) => {
  const id = (await add(app, 7, { title: "blog", start: "2999-01-13", due: "2999-01-20" }))!;
  const out = await render(app, 7);
  assertStringIncludes(out, `<li data-id=${id} data-repeat="" class="-resting">`);
  assertStringIncludes(out, `data-field=start><small>from Jan 13, 2999</small>`);
  assertEquals(out.includes("2999-01-20"), false);
  await set(app, 7, id, { start: "2020-01-13" });
  assertStringIncludes(await render(app, 7), `value="2999-01-20"`);
}));

test("a search finds by title and description, with the tasks above and below, folded out", () => withApp(async (app) => {
  const area = (await add(app, 7, { title: "Area" }))!, hit = (await add(app, 7, { title: "Import", parent_id: area }))!;
  await set(app, 7, hit, { description: "<p>Freigegeben für <b>Agenten</b></p>" });
  await add(app, 7, { title: "step", parent_id: hit });
  await add(app, 7, { title: "beside", parent_id: area });
  await app.db.exec`UPDATE task SET description = NULL WHERE title = ${"beside"}`; // as older rows have it
  const titles = (out: string) => [...out.matchAll(/<textarea[^>]*>([^<]*)</g)].map((m) => m[1]);
  const out = await render(app, 7, { search: " agenten FREIGEGEBEN " }, 0, { [area]: 1 });
  assertEquals(titles(out), ["Area", "Import", "step"]);
  assertStringIncludes(out, `data-id=${area} data-repeat="" class="-context">`);
  assertEquals(out.includes("class=-new"), false);
  assertEquals(titles(await render(app, 7, { search: "area" })).length, 4);
  assertEquals(titles(await render(app, 7, { search: " " })).length, 4);
  assertStringIncludes(await render(app, 7, { search: "b>" }), "Nothing found.");
  assertEquals(titles(await render(app, 7, { search: "agenten" }, hit)), []); // the task the block is set to is no row
  assertEquals((await render(app, 7, { guest: true }, area)).includes("-filter"), false);
}));

test("filtered by who is responsible, the tasks above tell where they stand; to choose from: who has some", () => withApp(async (app) => {
  const other = Number(await app.db.table("usr").insert({ username: "ada", given_name: "<Ada>" })), grp = Number(await app.db.table("grp").insert({ name: "Team" }));
  await app.db.table("usr").insert({ username: "stranger" });
  for (const usr_id of [7, other]) await app.db.table("usr_grp").insert({ usr_id, grp_id: grp });
  const area = (await add(app, 7, { title: "Area" }))!, hers = (await add(app, 7, { title: "hers", parent_id: area }))!;
  await grant(app, 7, area, grp, EDIT);
  await set(app, 7, hers, { usr_id: other });
  await add(app, 7, { title: "mine", parent_id: hers });
  await set(app, 7, (await add(app, 7, { title: "free", parent_id: area }))!, { usr_id: 0 });
  const titles = async (vars: Record<string, unknown>) => [...(await render(app, 7, vars)).matchAll(/<textarea[^>]*>([^<]*)</g)].map((m) => m[1]);
  assertEquals(await titles({ usr_id: String(other) }), ["Area", "hers"]);
  assertEquals(await titles({ usr_id: "0" }), ["Area", "free"]);
  assertEquals(await titles({ usr_id: "7", search: "hers" }), ["Area", "hers", "mine"]); // below what has the word
  assertEquals((await titles({ usr_id: "" })).length, 4);
  const ctx = { lang: "en", userId: 7, res: { headers: new Headers() } };
  assertEquals(String(await cms.node.parts.people({ app } as never, { ctx } as never)), `<option value=${other}>&lt;Ada&gt;</option>`);
}));
