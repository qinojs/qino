import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { assertEquals } from "@qino/qino/tests";

import { fs } from "../lib/fs.ts";

test("SettingsEditor saves the input captured before shadow DOM event retargeting", async () => {
  const source = await fs.text(import.meta.dirname + "/../pub/js/SettingsEditor.mjs");
  const listeners = new Map<string, (event: { target: unknown }) => void>();
  const writes: unknown[] = [];
  let timer: () => Promise<void>;
  let editor: { connectedCallback(): void };
  const item = { keys: [], setSchema() {}, sub: () => ({ set() {} }) };
  const settings = {
    get: () => Promise.resolve({}),
    "col-width": { put: (value: unknown) => { writes.push(value); return Promise.resolve(); } },
  };
  runInNewContext(source
    .replace(/^import .*;\n/gm, "")
    .replace(/^const itemJs(?:HtmlRenderer)? = .*;\n/gm, ""), {
    itemJs: Promise.resolve({ item: () => item }),
    itemJsHtmlRenderer: Promise.resolve(() => ""),
    api: { cms: { node: () => settings } },
    console,
    HTMLElement: class {
      addEventListener(type: string, listener: (event: { target: unknown }) => void) { listeners.set(type, listener); }
      getAttribute() { return "/api/cms/node/1912/settings"; }
      getRootNode() { return { getElementById: () => true }; }
    },
    customElements: { define: (_name: string, constructor: new () => typeof editor) => { editor = new constructor(); } },
    setTimeout: (callback: typeof timer) => { timer = callback; return 1; },
    clearTimeout() {},
  });
  editor!.connectedCallback();
  for (let i = 0; i < 10; i++) await Promise.resolve();

  const event = { target: { name: '["col-width"]', type: "number", valueAsNumber: 16 } as unknown };
  listeners.get("input")!(event);
  event.target = { tagName: "QINO-CMS" };
  await timer!();
  assertEquals(JSON.parse(JSON.stringify(writes)), [{ value: 16 }]);
});

test("the settings of the panel are asked for at the app's api, below a path of its own too", async () => {
  const pub = import.meta.dirname + "/../pub/js/", widgets = import.meta.dirname + "/../../cms.frontend/pub/panel/widgets/";
  const { ApiClient } = await import(pub + "ApiClient.js");
  const source = (await fs.text(pub + "SettingsEditor.mjs")).match(/const apiPath = [^]*?\n};/)![0];
  const asked = async (widget: string) => {
    // the address as the widget writes it, for a site at /shop/
    const written = (await fs.text(widgets + widget)).match(/<settings-editor source="([^"]+)"/)![1]
      .replace("${ctx.appUrl}", "/shop/").replace(/\$\{[^}]+\}/g, "7");
    const urls: string[] = [];
    const api = new ApiClient(new URL("https://site.test/shop/api/"));
    const real = globalThis.fetch;
    globalThis.fetch = ((url: string | URL | Request) => {
      urls.push(url instanceof Request ? url.url : String(url));
      return Promise.resolve(Response.json({}));
    }) as typeof fetch;
    try {
      await new Function("api", source + "return apiPath")(api)(written).get();
    } finally {
      globalThis.fetch = real;
    }
    return urls;
  };
  assertEquals(await asked("sets.js"), ["https://site.test/shop/api/cms/node/7/settings"]);
  assertEquals(await asked("superuser.js"), ["https://site.test/shop/api/core/settings/7"]);
});
