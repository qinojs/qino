// deno-lint-ignore-file require-await
import { test } from "node:test";
import { Access, AccessError, ApiError, NotFoundError, ValidationError, bildJsonItem, invoke, html, requestStorage } from "@qino/qino";
import { apiRequest, assertEquals, assertRejects, testContext } from "@qino/qino/tests";

import { cmsInstances } from "../lib/CMS.ts";
import { api } from "../api.ts";
import { cleanRequest, nodeFileAdd, nodeRemove, nodeRestore } from "../api-exports.ts";

class TextObj {
  id: number;
  value: string;
  constructor(id: number, value: string) {
    this.id = id;
    this.value = value;
  }
  string() { return this.value; }
  toString() { return this.value; }
}

const fakeFile = (slot: string) => ({ name: `orig-${slot}`, mime: "image/jpeg", vs: { size: 4711 }, url: async () => `/dbFile/${slot}` });

class FakeNode {
  id: number;
  accessLevel: number;
  vs: Record<string, unknown>;
  writes: Record<string, unknown> = {};
  titleValue = "Title";
  textValues: Record<string, string> = {};
  userChanges: Array<[unknown, number]> = [];
  groupChanges: Array<[unknown, number]> = [];
  childNodes: FakeNode[] = [];
  fileNames = ["file.jpg"];
  allFileNames = ["file.jpg", "placeholder.jpg"];
  deletedFiles: string[] = [];
  online = true;
  settings = bildJsonItem(null, async () => {}).proxy;

  constructor(id: number, accessLevel = 3, vs: Record<string, unknown> = {}) {
    this.id = id;
    this.accessLevel = accessLevel;
    this.vs = { id, module: "cms.cont.text", name: "", type: "p", ...vs };
  }

  exists() { return this; }
  async access() { return this.accessLevel; }
  set(data: string | Record<string, unknown>, value?: unknown) {
    const obj = typeof data === "string" ? { [data]: value } : data;
    Object.assign(this.writes, obj);
    Object.assign(this.vs, obj);
  }
  async title(lang?: string, value?: string) {
    if (value !== undefined) {
      this.titleValue = `${lang}:${value}`;
      return true;
    }
    return new TextObj(this.id * 10, this.titleValue);
  }
  async showTitle() { return new TextObj(this.id * 10, this.titleValue); }
  async page() { return this; }
  async url() { return `/n${this.id}`; }
  async isOnline() { return this.online; }
  async isPublic() { return true; }
  async text(name: string, lang?: string, value?: string) {
    if (value !== undefined) {
      this.textValues[name] = `${lang}:${value}`;
      return true;
    }
    this.textValues[name] ??= ""; // reading a field creates it, as the real node does
    return new TextObj(this.id * 100, this.textValues[name]);
  }
  async texts() {
    return new Map(Object.entries(this.textValues).map(([name, value]) => [name, {
      id: this.id * 100,
      lang: () => ({ get: async () => value }),
    }]));
  }
  html(vars = {}) { return html.raw(`<div>${JSON.stringify(vars)}</div>`); }
  htmlPart(part: string, vars = {}) { return part === "missing" ? undefined : `<span>${part}:${JSON.stringify(vars)}</span>`; }
  children(opt: Record<string, unknown>) {
    return new Map(this.childNodes
      .filter((node) => !opt.type || node.vs.type === opt.type)
      .map((node) => [node.id, node]));
  }
  conts() { return []; }
  createChild() { return new FakeNode(3, this.accessLevel); }
  copied?: FakeNode;
  copy() { return this.copied = new FakeNode(5, this.accessLevel, { ...this.vs, id: 5 }); }
  createCont({ module }: { module: string }) {
    const cont = new FakeNode(4, 3, { type: "c", module });
    cont.settings = bildJsonItem(JSON.stringify({ cols: 2 }), async () => {}).proxy;
    return cont;
  }
  files() { return new Map(this.fileNames.map((slot) => [slot, fakeFile(slot)])); }
  filesAndPlaceholders() { return new Map(this.allFileNames.map((slot) => [slot, fakeFile(slot)])); }
  deleteFile(name: string) { this.deletedFiles.push(name); return true; }
  changeUser(user: unknown, access: number) { this.userChanges.push([user, access]); }
  changeGroup(group: unknown, access: number) { this.groupChanges.push([group, access]); }
  bough() { return new Map([[this.id, this]]); }
}

async function setup(access = 3) {
  const nodes = new Map<number, FakeNode>();
  nodes.set(1, new FakeNode(1, access));
  nodes.set(2, new FakeNode(2, 0));
  const user = { id: 9, superuser: false, toString: () => "9" };
  const ctx = await testContext({ userId: 9, app: {
    languages: { all: ["de", "en"] },
    db: {
      one: () => null,
      table: (name: string) => ({
        row: () => name === "usr" ? user : null,
      }),
    },
  } });
  cmsInstances.set(ctx.app, {
    moduleAccess: () => 3,
    node: (id: number) => nodes.get(Number(id)) ?? { exists: () => undefined },
    getModules: () => ({ "cms.cont.text": { dir: undefined, description: "Rich text", plugin: { cms: { node: { settingsSchema: { properties: { cols: {} } } } } } } }),
    getLayouts: () => ({ "cms.layout.system": { dir: undefined, description: "", plugin: {} } }),
  } as never);
  ctx.lang = "de";
  return { ctx, nodes };
}

test("cms api: node title/text/flags write through resolved node", async () => {
  const { ctx, nodes } = await setup();
  const node = nodes.get(1)!;

  await requestStorage.run(ctx, async () => {
    assertEquals(await invoke(api, "PUT", "/node/1/title", { value: "Hallo" }), { changed: true });
    assertEquals(await invoke(api, "PUT", "/node/1/text/main", { value: "Text", lang: "en" }), { changed: true });
    const patched: any = await invoke(api, "PATCH", "/node/1", { visible: true, searchable: false, onlineStart: "2024-01-01T00:00:00Z", onlineEnd: "" });
    assertEquals(patched.id, 1);
    assertEquals(patched.visible, 1);
    for (const onlineStart of ["soon", "Tomorrow", "2024-13-01T00:00"]) await assertRejects(() => invoke(api, "PATCH", "/node/1", { onlineStart }), Error, "Invalid time");
    // the name is what code finds a page by: only a superuser changes it
    await assertRejects(() => invoke(api, "PATCH", "/node/1", { name: "system" }), AccessError);
    assertEquals(node.writes.name, undefined);
    (ctx.user as { superuser: boolean }).superuser = true;
    await invoke(api, "PATCH", "/node/1", { name: "n1" });
  });

  assertEquals(node.titleValue, "de:Hallo");
  assertEquals(node.textValues.main, "en:Text");
  assertEquals(node.writes.visible, 1);
  assertEquals(node.writes.searchable, 0);
  assertEquals(node.writes.name, "n1");
  assertEquals(node.writes.online_start, 1704067200);
  assertEquals(node.writes.online_end, null);
});

test("cms api: text fields are listed and read back without being created", async () => {
  const { ctx, nodes } = await setup();
  const node = nodes.get(1)!;

  await requestStorage.run(ctx, async () => {
    await invoke(api, "PUT", "/node/1/text/main", { value: "Hallo", lang: "de" });
    assertEquals(await invoke(api, "GET", "/node/1/texts"), { main: 100 });
    assertEquals(await invoke(api, "GET", "/node/1/text/main", { lang: "de" }), "de:Hallo");
    assertEquals(await invoke(api, "GET", "/node/1/text/unknown"), null);
  });

  assertEquals(Object.keys(node.textValues), ["main"]); // the read did not create "unknown"
});

test("cms api: named text fields are created for a writer and answered alone", async () => {
  const { ctx, nodes } = await setup();
  const node = nodes.get(1)!;
  node.textValues.other = "de:kept";

  const out = await requestStorage.run(ctx, () =>
    invoke(api, "GET", "/node/1/texts", { names: "intro, title" })); // spaces are trimmed

  assertEquals(Object.keys(out as object).sort(), ["intro", "title"]); // "other" is not asked for
  assertEquals(Object.keys(node.textValues).sort(), ["intro", "other", "title"]);
});

test("cms api: naming text fields creates nothing without write access", async () => {
  const { ctx, nodes } = await setup(1); // read access only
  const node = nodes.get(1)!;

  const out = await requestStorage.run(ctx, () => invoke(api, "GET", "/node/1/texts", { names: "intro" }));

  assertEquals(out, {});
  assertEquals(Object.keys(node.textValues), []);
});

test("cms api: text reads pass the output allowlist", async () => {
  const { ctx, nodes } = await setup();
  nodes.get(1)!.textValues.main = '<strong>Title</strong><img src=x onerror="alert(1)"><script>alert(2)</script>';

  await requestStorage.run(ctx, async () => {
    const texts: any = await invoke(api, "GET", "/node/1/texts", { values: true, lang: "de" });
    const one = await invoke(api, "GET", "/node/1/text/main", { lang: "de" });
    for (const value of [texts.main.value, one]) {
      assertEquals(String(value).includes("<strong>Title</strong>"), true);
      assertEquals(String(value).includes("onerror"), false);
      assertEquals(String(value).includes("<script"), false);
    }
  });
});

test("cms api: html and html parts render through node helpers", async () => {
  const { ctx } = await setup();
  await requestStorage.run(ctx, async () => {
    assertEquals(await invoke(api, "GET", "/node/1/html", { vars: { a: 1 } }), '<div>{"a":1}</div>');
    assertEquals(await invoke(api, "POST", "/node/1/html", { vars: { b: 2 } }), '<div>{"b":2}</div>');
    assertEquals(await invoke(api, "GET", "/node/1/html/part/teaser", { vars: { c: 3 } }), '<span>teaser:{"c":3}</span>');
    await assertRejects(() => invoke(api, "GET", "/node/1/html/part/missing"), NotFoundError, 'Unknown part "missing"');
  });
});

test("cms api: contents returns readable content tree", async () => {
  const { ctx, nodes } = await setup();
  const node = nodes.get(1)!;
  const child = new FakeNode(10, 1, { type: "c", module: "cms.cont.text", name: "main" });
  child.titleValue = "Main";
  const hidden = new FakeNode(11, 0, { type: "c", module: "cms.cont.text", name: "hidden" });
  node.childNodes = [child, hidden];

  await requestStorage.run(ctx, async () => {
    assertEquals(await invoke(api, "GET", "/node/1/contents"), [{
      id: 10,
      module: "cms.cont.text",
      name: "main",
      title: "Main",
    }]);
  });
});

test("cms api: contents post returns rendered html and the block's shape", async () => {
  const { ctx } = await setup();
  ctx.app.modules.get = (name) => name === "cms.text" ? {} as never : undefined;
  await requestStorage.run(ctx, async () => {
    assertEquals(await invoke(api, "POST", "/node/1/contents", { module: "cms.text" }), {
      id: 4,
      html: "<div>{}</div>",
      contents: [],
      texts: {},
      files: { "file.jpg": { name: "orig-file.jpg", mime: "image/jpeg", size: 4711, url: "/dbFile/file.jpg" }, "placeholder.jpg": { placeholder: true } },
      settings: { cols: 2 },
    });
  });
});

test("cms api: contents post rejects unknown modules before creating a block", async () => {
  const { ctx, nodes } = await setup();
  ctx.app.modules.get = () => undefined;
  nodes.get(1)!.createCont = () => { throw new Error("Must not create a block"); };
  await requestStorage.run(ctx, async () => {
    const error = await assertRejects(
      () => invoke(api, "POST", "/node/1/contents", { module: "cms.cont.gibtsnicht" }),
      ValidationError,
    );
    assertEquals(error.data, { issues: [{ message: 'Unknown module "cms.cont.gibtsnicht"', path: ["module"] }], where: "input" });
  });
});

test("cms api: files lists placeholders", async () => {
  const { ctx } = await setup();
  await requestStorage.run(ctx, async () => {
    const file = { name: "orig-file.jpg", mime: "image/jpeg", size: 4711, url: "/dbFile/file.jpg" };
    assertEquals(await invoke(api, "GET", "/node/1/files"), { "file.jpg": file, "placeholder.jpg": { placeholder: true } });
  });
});

test("cms api: delete all files includes placeholders", async () => {
  const { ctx, nodes } = await setup();
  const node = nodes.get(1)!;

  await requestStorage.run(ctx, async () => {
    assertEquals(await invoke(api, "DELETE", "/node/1/files/all"), { ok: true });
  });

  assertEquals(node.deletedFiles, ["file.jpg", "placeholder.jpg"]);
});

test("cms api: file slots are addressed apart from files sub-routes", async () => {
  const { ctx, nodes } = await setup();
  await requestStorage.run(ctx, () => invoke(api, "DELETE", "/node/1/file/all"));
  assertEquals(nodes.get(1)!.deletedFiles, ["all"]);
});

test("cms api: user access and group access write through node", async () => {
  const { ctx, nodes } = await setup();
  const node = nodes.get(1)!;

  await requestStorage.run(ctx, async () => {
    assertEquals(await invoke(api, "PUT", "/node/1/access/users/5", { access: 2 }), { ok: true });
    assertEquals(await invoke(api, "PUT", "/node/1/access/groups/6", { access: 1 }), { ok: true });
  });

  assertEquals(node.userChanges, [[5, 2]]);
  assertEquals(node.groupChanges, [[6, 1]]);
});

test("cms api: resolve rejects missing and unreadable nodes", async () => {
  const { ctx } = await setup();
  await requestStorage.run(ctx, async () => {
    await assertRejects(() => invoke(api, "GET", "/node/99"), NotFoundError);
    await assertRejects(() => invoke(api, "GET", "/node/2"), AccessError);
  });
});

test("cms api: offline nodes are readable for writers only", async () => {
  for (const [access, readable] of [[1, false], [2, true]] as const) {
    const { ctx, nodes } = await setup(access);
    nodes.get(1)!.online = false;
    await requestStorage.run(ctx, async () => {
      const read = invoke(api, "GET", "/node/1/text/main");
      if (readable) await read;
      else await assertRejects(() => read, AccessError);
    });
  }
});

test("cms api: node write access is required for mutations", async () => {
  const { ctx } = await setup(1);
  await requestStorage.run(ctx, async () => {
    await assertRejects(() => invoke(api, "PUT", "/node/1/title", { value: "Nope" }), AccessError);
  });
});

test("cms api: helper errors are typed and keep their HTTP status and message", async () => {
  const { ctx } = await setup();
  ctx.app.db.transaction = (fn) => fn();
  Object.assign(cmsInstances.get(ctx.app)!, { nodeByPath: () => null });
  ctx.app.dbFiles.file = async () => ({ access: () => false }) as never;
  await requestStorage.run(ctx, async () => {
    for (const [run, status, message] of [
      [() => nodeRemove({ parent: () => null }), 500, "No trash page (system/trash)"],
      [() => nodeRestore({}), 400, "Node is not in trash"],
      [() => nodeFileAdd({} as never, 1), 403, "Forbidden"],
      [() => nodeFileAdd({} as never, "/local/file"), 403, "Forbidden"],
    ] as const) {
      const error = await assertRejects(run, status === 403 ? AccessError : ApiError, message);
      assertEquals(error.status, status);
      const res = await apiRequest({ test: { get: { access: Access.PUBLIC, execute: run } } }, "/test");
      assertEquals(res.status, status);
      assertEquals(await res.json(), { error: message, ...(status === 403 && { code: "access" }) });
    }
  });
});

test("cms api: validation rejects wrong params and payloads before writing", async () => {
  const { ctx, nodes } = await setup();
  const node = nodes.get(1)!;

  await requestStorage.run(ctx, async () => {
    await assertRejects(() => invoke(api, "PUT", "/node/not-a-number/title", { value: "Nope" }), ValidationError);
    await assertRejects(() => invoke(api, "PUT", "/node/1/title", {}), ValidationError);
    await assertRejects(() => invoke(api, "PUT", "/node/1/files", { sort: "file.txt" }), ValidationError);
  });

  assertEquals(node.titleValue, "Title");
  assertEquals(node.writes, {});
});

test("cms api: modules lists content and layout modules, module adds the schema", async () => {
  const { ctx } = await setup();
  await requestStorage.run(ctx, async () => {
    assertEquals(await invoke(api, "GET", "/modules"), [
      { name: "cms.cont.text", kind: "cont", description: "Rich text" },
      { name: "cms.layout.system", kind: "layout", description: "" },
    ]);
    assertEquals(await invoke(api, "GET", "/module/cms.cont.text"), { name: "cms.cont.text", kind: "cont", description: "Rich text", settings: { properties: { cols: {} } } });
    await assertRejects(() => invoke(api, "GET", "/module/cms.cont.nope"), NotFoundError);
  });
});

test("cms api: modules hides what the user may not insert", async () => {
  const { ctx } = await setup();
  // deno-lint-ignore no-explicit-any
  (cmsInstances.get(ctx.app) as any).moduleAccess = () => 2; // below ADMIN
  await requestStorage.run(ctx, async () => {
    assertEquals(await invoke(api, "GET", "/modules"), []);
  });
});

test("cms api: admin access is required for access mutations", async () => {
  const { ctx } = await setup(2);
  await requestStorage.run(ctx, async () => {
    await assertRejects(() => invoke(api, "PUT", "/node/1/access", { value: 1 }), AccessError);
    await assertRejects(() => invoke(api, "PUT", "/node/1/access/users/5", { access: 2 }), AccessError);
    await assertRejects(() => invoke(api, "PUT", "/node/1/access/groups/6", { access: 1 }), AccessError);
  });
});

test("cms api: a request is stored the way routing matches it", () => {
  assertEquals(cleanRequest(" /menu/ "), "menu");
  assertEquals(cleanRequest("//a//b//"), "a//b");
  assertEquals(cleanRequest("/"), ""); // "/" is the entry link, and that is the empty request
});

test("cms api: a copy keeps everything but the name, which stays with the original", async () => {
  const { ctx, nodes } = await setup();
  const node = nodes.get(1)!;
  node.vs.name = "system";
  await requestStorage.run(ctx, () => invoke(api, "POST", "/node/1/copy", {}));
  assertEquals([node.copied?.vs.name, node.vs.name], [null, "system"]);
});
