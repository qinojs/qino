// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { FileTransformer, toTools } from "@qino/qino";
import { assertEquals, fakeCms, fakeRender } from "@qino/qino/tests";

import { api, init } from "../plugin.ts";
import manifest from "../manifest.json" with { type: "json" };

const { name, dependencies } = manifest;

test("cms.filebrowser: metadata and api shape are wired", () => {
  assertEquals(name, "cms.filebrowser");
  assertEquals(dependencies, ["cms"]);
  const tools = toTools(api);
  assertEquals(tools.map((tool) => tool.name), ["search_get"]);
  assertEquals(tools[0].parameters, {
    type: "object",
    properties: { s: { type: "string" } },
    required: [],
  });
});

test("cms.filebrowser: init registers page:render-after asset hook", async () => {
  type Handler = (...args: any[]) => any;
  const handlers: Record<string, Handler[]> = {};
  const app = {
    on(name: string, fn: Handler) {
      (handlers[name] ??= []).push(fn);
    },
    db: { row: () => null, on() {} },
  };
  fakeCms(app, { on: app.on });
  init(app as any, { signal: new AbortController().signal });
  assertEquals(handlers["page:render-after"].length, 1);

  const added: string[] = [];
  await handlers["page:render-after"][0]({
    ctx: {
      req: { query: {}, moduleUrl: "/m/" },
      state: { cms: { editmode: true } },
      res: { html: { scripts: { add: (url: string) => added.push(url) } } },
    },
  });
  assertEquals(added, ["/m/cms.filebrowser/pub/init.mjs"]);
});

test("cms.filebrowser: on mysql the file text is searched through its fulltext index", async () => {
  let sqlText = "";
  const app = {
    db: {
      dialect: "mysql",
      query: (...a: any[]) => {
        [sqlText] = fakeRender(a[0], a.slice(1));
        return [];
      },
    },
    dbFiles: { file: () => undefined },
  };
  fakeCms(app, { node: () => ({}) } as never);

  await api.search.get!.execute({ s: "cat" }, { app } as any);
  assertEquals(sqlText.includes("MATCH(f.text) AGAINST"), true);
  assertEquals(sqlText.includes("f.text LIKE"), false);
});

test("cms.filebrowser: search groups existing accessible files by md5", async () => {
  const dbFiles: Record<number, any> = {
    1: {
      name: "a.jpg",
      extension: "jpg",
      exists: () => true,
      access: () => true,
      url: () => "/file/a.jpg",
    },
    2: {
      name: "a-copy.jpg",
      extension: "jpg",
      exists: () => true,
      access: () => true,
      url: () => "/file/a-copy.jpg",
    },
    3: {
      name: "private.jpg",
      extension: "jpg",
      exists: () => true,
      access: () => false,
      url: () => "/file/private.jpg",
    },
  };
  const app = {
    db: {
      query: (...a: any[]) => {
        const [sqlText, params] = fakeRender(a[0], a.slice(1));
        assertEquals(params.slice(0, 2), ["%cat%", "%cat%"]); // no dialect → LIKE over the extracted text
        assertEquals(sqlText.includes("`f`.`id` = ?"), false); // text input never compares the integer id
        return [
          { pid: 10, id: 1, mime: "image/jpeg", name: "a.jpg", md5: "same", access: 1 },
          { pid: 11, id: 2, mime: "image/jpeg", name: "a-copy.jpg", md5: "same", access: 1 },
          { pid: 13, id: 2, mime: "image/jpeg", name: "a-copy.jpg", md5: "same", access: 1 }, // a page the user must not see
          { pid: 12, id: 3, mime: "image/jpeg", name: "private.jpg", md5: "private", access: 1 },
        ];
      },
    },
    dbFiles: {
      file: (id: number) => dbFiles[id],
    },
  };
  fakeCms(app, {
    node: (id: number) => ({
      id,
      access: () => id === 13 ? 0 : 1,
      title: () => ({ string: () => `Page ${id}` }),
    }),
  } as never);
  const ctx = { app };

  const res = await api.search.get!.execute({ s: "cat" }, ctx as any);
  assertEquals(res, [{
    id: 1,
    mime: "image/jpeg",
    thumb: await FileTransformer.capabilities.magick ? "/file/a.jpg" : undefined,
    name: "a.jpg",
    pages: { "10": "Page 10", "11": "Page 11" },
  }]);
});
