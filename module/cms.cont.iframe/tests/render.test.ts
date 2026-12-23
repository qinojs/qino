import { test } from "node:test";
import { assert, assertEquals, assertStringIncludes, fakeT } from "@qino/qino/tests";

import { cms } from "../plugin.ts";

const render = async (settings: Record<string, unknown>, edit = false) => {
  const csp: Record<string, boolean> = {};
  const node = {
    app: { t: fakeT },
    edit: () => edit,
    showTitle: () => Promise.resolve({ plain: () => "" }),
    settings: new Proxy({}, { get: (_, k) => () => settings[k as string] }),
  };
  return { out: String(await cms.node.render(node as never, { ctx: { res: { csp: { "frame-src": csp } } } } as never)), csp: Object.keys(csp) };
};

test("cms.cont.iframe: shows the page and allows its origin", async () => {
  const { out, csp } = await render({ url: " https://book.example.com/a?b=1&c=2 " });
  assertStringIncludes(out, 'src="https://book.example.com/a?b=1&amp;c=2" title="book.example.com"');
  assertStringIncludes(out, "--height:30rem;--ratio:auto");
  assertEquals(csp, ["https://book.example.com"]);
});

test("cms.cont.iframe: a ratio needs no height, but may have a least one", async () => {
  assertStringIncludes((await render({ url: "https://example.com", ratio: "16/9" })).out, "--height:0px;--ratio:16/9");
  assertStringIncludes((await render({ url: "https://example.com", ratio: "16/9", "min-height": "320" })).out, "--height:320px;--ratio:16/9");
  assertStringIncludes((await render({ url: "https://example.com", "min-height": "80vh" })).out, "--height:80vh;--ratio:auto");
});

test("cms.cont.iframe: only web addresses, and only editors see a hint", async () => {
  for (const url of [undefined, "", "javascript:alert(1)", "data:text/html,x", "<iframe src=x>"]) {
    assertEquals(await render({ url }), { out: "<div></div>", csp: [] });
  }
  assert((await render({}, true)).out.includes("Set the address"));
});
