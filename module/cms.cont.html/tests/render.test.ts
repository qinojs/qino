// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { fs, requestStorage } from "@qino/qino";
import { assertEquals, assertStringIncludes } from "@qino/qino/tests";

import { cms } from "../plugin.ts";
import manifest from "../manifest.json" with { type: "json" };

const { name } = manifest;

const fakeCtx = () => ({ app: { modules: { linked: () => false } }, req: { appUrl: "/app/" }, res: { html: { styles: new Set<string>(), scripts: new Set<string>() } } });

const t = Object.assign((s: TemplateStringsArray) => s.join(""), { in: () => t });

function fakeNode(dir: string, edit: boolean, access = 2) {
  return {
    id: 7,
    edit: () => edit,
    access: () => Promise.resolve(access),
    app: { dir, dev: false, t, modules: { linked: () => [] } },
    module: { name, data: `${dir}data/${name}/`, dataUrl: `/app/d/${name}/` },
    cms: { text: (_n: any, part: string) => `<p>${part}</p>` },
  };
}

const render = (node: any, ctx: any) => requestStorage.run(ctx, () => cms.node.render(node));

test("cms.cont.html: renders the file of the node, unknown to the parser stays as written", async () => {
  const dir = await fs.tempDir() + "/";
  await fs.mkdir(`${dir}data/${name}/pub/`);
  await fs.write(`${dir}data/${name}/7.html`, "<div><script>if (a < b) x();</script></div>");
  await fs.write(`${dir}data/${name}/pub/7.js`, "");

  const ctx = fakeCtx();
  assertEquals(await render(fakeNode(dir, false), ctx), "<div><script>if (a < b) x();</script></div>");
  assertEquals([...ctx.res.html.scripts], [`/app/d/${name}/pub/7.js`]);
  assertEquals([...ctx.res.html.styles], []); // no css file
  await fs.remove(dir, { recursive: true });
});

test("cms.cont.html: the first render in edit mode creates only HTML, the example stays commented out", async () => {
  const dir = await fs.tempDir() + "/";
  const ctx = fakeCtx();
  const out = String(await render(fakeNode(dir, true), ctx));
  assertStringIncludes(out, "<div>");
  assertEquals(out.includes("cms-text"), false); // examples are comments, nothing is created
  assertStringIncludes(out, "This HTML block is empty."); // not an invisible block
  const source = await fs.text(`${dir}data/${name}/7.html`);
  assertStringIncludes(source, "<!-- editable text");
  assertStringIncludes(source, "cms-link=page");
  assertEquals([...ctx.res.html.styles], []);
  assertEquals([...ctx.res.html.scripts], []);
  await fs.remove(dir, { recursive: true });
});

test("cms.cont.html: without a file a visitor sees nothing", async () => {
  const dir = await fs.tempDir() + "/";
  assertEquals(await render(fakeNode(dir, false), fakeCtx()), "<div></div>");
  await fs.remove(dir, { recursive: true });
});
