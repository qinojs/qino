// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { fs, magick, requestStorage } from "@qino/qino";
import { assert, assertEquals, testContext } from "@qino/qino/tests";

import { cms_image } from "../mod.ts";
import { imageData } from "../imageData.ts";

test("cms.image: SVG dimensions use root attributes and viewBox", async () => {
  const dir = await fs.tempDir();
  const path = dir + "/image.svg";
  const file = { path, ensureVs: () => ({ mime: "image/svg+xml" }), transform: () => ({ path }), url: () => "/original.svg" };
  try {
    for (const [attributes, w, h] of [
      ['viewBox="-10 0 400 200"', 400, 200],
      ['width="120" height="90" viewBox="0 0 400 200"', 120, 90],
      ['height="80" viewBox="0,0,400,200"', 160, 80],
      ['width="100%" height="100%" viewBox="0 0 400 200"', 400, 200],
      ['height="80px" width="120px"', 120, 80],
      ['height="1in" width="72pt" viewBox="0 0 400 200"', 400, 200],
      ['width="100" viewBox="0 0 0 0"', 800, 600],
      ['', 800, 600],
    ] as const) {
      await fs.write(path, `<!-- <svg width="999"> --><svg ${attributes}><svg width="999"/></svg>`);
      const data = await imageData(file as any, {}, { cache: dir + "/cache/" } as any);
      assertEquals([data.w, data.h], [w, h], attributes);
    }
  } finally {
    await fs.remove(dir, { recursive: true });
  }
});

test("cms.image: a photo lying on its side is measured upright", { skip: !await magick.available() }, async () => {
  const dir = await fs.tempDir();
  try {
    await fs.write(dir + "/dot.gif", Uint8Array.fromBase64("R0lGODlhAQABAIAAAP///////yH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="));
    await magick.run(dir + "/dot.gif", ["-resize", "64x32!"], dir + "/flat.jpg");
    const jpg = await fs.bytes(dir + "/flat.jpg");
    const exif = Uint8Array.fromHex("ffe100224578696600004d4d002a00000008000101120003000000010006000000000000"); // orientation 6
    await fs.write(dir + "/photo.jpg", new Uint8Array([...jpg.slice(0, 2), ...exif, ...jpg.slice(2)]));
    for (const [name, size] of [["flat", [64, 32]], ["photo", [32, 64]]] as const) {
      const file = { path: `${dir}/${name}.jpg`, ensureVs: () => ({ mime: "image/jpeg" }), url: () => "" };
      const { w, h } = await imageData(file as any, {}, { cache: dir + "/cache/" } as any);
      assertEquals([w, h], [...size]);
    }
  } finally {
    await fs.remove(dir, { recursive: true });
  }
});

test("cms.image: finished SVGs use the requested quality inline and across display sizes", async () => {
  const dir = await fs.tempDir();
  try {
    const ctx = await testContext({ app: { modules: { get: () => ({ cache: dir + "/cache/" }) } } });
    const file = {
      path: dir + "/image.svg",
      name: "logo.svg",
      ensureVs: () => ({ mime: "image/svg+xml", md5: "svg" }),
      url: (params?: unknown) => {
        assertEquals(params, { q: 37 });
        return "/dbFile/1/u-svg/q-37/logo.svg";
      },
      transform: (params: unknown) => {
        assertEquals(params, { q: 37 });
        return { path: dir + "/optimized.svg", mime: "image/svg+xml" };
      },
    };
    const source = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 200"><text>Grün</text></svg>';
    await fs.write(file.path, source.replace('</svg>', '<!--' + 'x'.repeat(4096) + '--></svg>'));
    await fs.write(dir + "/optimized.svg", source);
    const inline = String(await requestStorage.run(ctx, () => cms_image(file as any, { width: 200, quality: 37, fit: "cover" })));
    assertEquals(inline.includes(' data-fixed-src'), false);
    assertEquals(inline.includes('style="--image-width:200px;--aspect-ratio:200/100"'), true);
    assertEquals(inline.includes('fit="cover"'), false);
    assertEquals(inline.includes('background-'), false);
    assertEquals(inline.includes('object-position'), false);
    assertEquals(inline.includes('src="data:image/svg+xml,' + encodeURIComponent(source) + '"'), true);

    await fs.write(dir + "/optimized.svg", source.replace('</svg>', '<!--' + 'x'.repeat(2048) + '--></svg>'));
    for (const [width, ratio] of [[100, "100/50"], [500, "400/200"]] as const) {
      const out = String(await requestStorage.run(ctx, () => cms_image(file as any, { width, height: 200, fit: "contain", quality: 37 })));
      assertEquals(out.includes('src="/dbFile/1/u-svg/q-37/logo.svg"'), true);
      assertEquals(out.includes(`--aspect-ratio:${ratio}"`), true);
      assertEquals(out.includes('fit="contain"'), true);
      assertEquals(out.includes('data:image/png'), false);
    }
  } finally {
    await fs.remove(dir, { recursive: true });
  }
});

test("cms.image: cms_image renders escaped image component from cached data", async () => {
  const dir = await fs.tempDir();
  try {
    await fs.mkdir(dir + "/cache/cms.image/");
    const md5 = "abc123";
    const cacheFile = dir + `/cache/cms.image/data-v2-${md5}.45.55.320.180.42.60.30..json`;
    await fs.write(cacheFile, JSON.stringify({
      w: 320,
      h: 180,
      vpos: 45,
      hpos: 55,
      preview: "data:image/png;base64,preview",
    }));

    const mod = { cache: dir + "/cache/cms.image/" };
    const ctx = await testContext({ app: { modules: { get: () => mod } } });
    const dbFile = {
      path: dir + "/image.jpg",
      ensureVs: () => ({
        md5,
        vpos: 45,
        hpos: 55,
        name: "hello_world.jpg",
      }),
      url: (params: Record<string, unknown>) => "/dbFile?" + new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString(),
    };

    const out = String(await requestStorage.run(ctx, () => cms_image(dbFile as any, {
      width: 320,
      height: 180,
      alt: `<Alt>`,
      class: `hero"image`,
      loading: "lazy",
      css: { "object-fit": "cover" },
    })));

    assertEquals(out.includes('<cms-image style="object-fit:cover;--image-width:320px;background-image:url(data:image/png;base64,preview);background-position:55% 45%;--aspect-ratio:320/180"'), true);
    assertEquals(out.includes('style="object-position:55% 45%"'), true);
    assertEquals(out.includes(' class="hero&quot;image"'), true);
    assertEquals(out.includes(' loading="lazy"'), true);
    assertEquals(out.includes('src="/dbFile?w=320&amp;h=180&amp;vpos=45&amp;hpos=55&amp;q=85"'), true);
    assertEquals(out.includes('alt="&lt;Alt&gt;"'), true);
    assertEquals([...ctx.res.html.legacyScripts], ["/m/cms.image/pub/cms-image.js"]);

    // read once: later renders come from memory, the request path touches no file
    await fs.remove(cacheFile);
    const again = String(await requestStorage.run(ctx, () => cms_image(dbFile as any, { width: 320, height: 180, alt: "x" })));
    assertEquals(again.includes("background-image:url(data:image/png;base64,preview)"), true);
  } finally {
    await fs.remove(dir, { recursive: true });
  }
});

test("cms.image: cms_image derives alt text from file name", async () => {
  const dir = await fs.tempDir();
  try {
    await fs.mkdir(dir + "/cache/cms.image/");
    const md5 = "def456";
    const cacheFile = dir + `/cache/cms.image/data-v2-${md5}.50.50.100.50.42.60.30.contain.json`;
    await fs.write(cacheFile, JSON.stringify({
      w: 100,
      h: 50,
      vpos: 50,
      hpos: 50,
      preview: "",
    }));

    const ctx = await testContext({ app: { modules: { get: () => ({ cache: dir + "/cache/cms.image/" }) } } });
    const dbFile = {
      path: dir + "/image.jpg",
      name: "product_photo.webp",
      ensureVs: () => ({
        md5,
        vpos: 50,
        hpos: 50,
      }),
      url: (params: Record<string, unknown>) => "/dbFile?" + new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString(),
    };

    const out = String(await requestStorage.run(ctx, () => cms_image(dbFile as any, {
      width: 100,
      height: 50,
      fit: "contain",
    })));

    assertEquals(out.includes("max=true"), true);
    assertEquals(out.includes('alt="Product Photo"'), true);
  } finally {
    await fs.remove(dir, { recursive: true });
  }
});

test("cms.image: with `if`, a file row without content renders nothing", async () => {
  const ctx = await testContext({ app: { modules: { get: () => ({ cache: "/nonexistent/" }) } } });
  const empty = { exists: () => Promise.resolve(true), vs: { md5: "" }, url: () => "/dbFile/1/u-/" };
  assertEquals(String(await requestStorage.run(ctx, () => cms_image(empty as any, { if: 1 }))), "");
});

test("cms.image: editable, an empty slot shows without asking for a file", async () => {
  const ctx = await testContext({ app: { modules: { get: () => ({ cache: "/nonexistent/" }) } } });
  const empty = { exists: () => Promise.resolve(true), ensureVs: () => Promise.resolve({ md5: "" }), vs: { md5: "" }, name: "", url: () => "/dbFile/1/u-/" };
  const options = { if: 1, editable: "/dbFile/1/" };
  const out = String(await requestStorage.run(ctx, () => cms_image(empty as any, options)));
  assertEquals(options.if, 1); // the caller may use them again
  assert(!out.includes(" if="));
  assert(out.includes('dbfile-editable="/dbFile/1/"') && out.includes('src="data:image/gif') && !out.includes("/dbFile/1/u-/"));
});
