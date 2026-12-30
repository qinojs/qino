import { test } from "node:test";
import { fs } from "../lib/fs.ts";
import { assertEquals, assertRejects } from "./deps.ts";
import { FileTransformer } from "../lib/transform/FileTransformer.ts";
import * as magick from "../lib/transform/magick.ts";
import * as rsvg from "../lib/transform/rsvg.ts";

import type { TransformOptions } from "../lib/transform/types.ts";

const skip = !await magick.available() && "no ImageMagick";
const TYPES = { jpg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", tiff: "image/tiff", bmp: "image/bmp",
  ico: "image/x-icon", pdf: "application/pdf", avif: "image/avif" };
const svg = (inner: string) => `<?xml version="1.0"?><svg viewBox="0 0 64 32" xmlns="http://www.w3.org/2000/svg"
  xmlns:xlink="http://www.w3.org/1999/xlink">${inner}</svg>`;

async function setup() {
  const dir = await fs.tempDir(), tf = FileTransformer.create({ cacheDir: dir + "/cache" });
  await fs.write(dir + "/base", Uint8Array.fromBase64("R0lGODlhAQABAIAAAP///////yH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="));
  return { dir, tf, [Symbol.asyncDispose]: () => fs.remove(dir, { recursive: true }) };
}

test("magick: converts each image format, whatever type it was declared as", { skip }, async () => {
  await using t = await setup();
  for (const [ext, mime] of Object.entries(TYPES)) {
    if (ext === "avif" && !await magick.avifSupported()) continue;
    const made = `${t.dir}/src.${ext}`, stored = `${t.dir}/${ext}`; // stored files have no extension
    await magick.run(t.dir + "/base", ["-resize", "64x32!"], made);
    await fs.copy(made, stored);
    for (const type of ext === "pdf" ? [mime] : [mime, "image/png"]) {
      const res = await t.tf.transform(stored, { w: 20, fmt: "png" }, type);
      assertEquals([ext, type, res.error, res.mime], [ext, type, undefined, "image/png"]);
      assertEquals([ext, (await magick.identify(res.path, "%w")) === "20"], [ext, true]);
    }
  }
  await magick.run(t.dir + "/base", ["-resize", "64x32!"], t.dir + "/src.psd");
  await fs.copy(t.dir + "/src.psd", t.dir + "/psd");
  assertEquals(await magick.identify(t.dir + "/psd", "%m"), "PSD"); // converting gives one file per layer
});

test("magick: a disguised file that names others is not opened", { skip }, async () => {
  await using t = await setup();
  await fs.write(t.dir + "/secret", "secret");
  const traps = [
    svg(`<image xlink:href="text:${t.dir}/secret" width="64" height="32"/>`),
    `push graphic-context\nviewbox 0 0 64 32\nimage over 0,0 64,32 "${t.dir}/secret"\npop graphic-context\n`,
    `<?xml version="1.0"?><image><read filename="${t.dir}/secret"/></image>`,
    `%!PS\n(${t.dir}/secret) run showpage\n`,
    "",
  ];
  for (const [i, trap] of traps.entries()) {
    const path = `${t.dir}/trap${i}`;
    await fs.write(path, trap);
    await assertRejects(() => magick.identify(path, "%w"), Error, "unsupported");
    for (const type of ["image/png", "image/gif", "application/pdf"]) {
      const res = await t.tf.transform(path, { w: 20 }, type);
      assertEquals([i, type, res.transformed, !!res.error], [i, type, false, true]);
    }
  }
});

test("svg: still becomes png, jpg and avif, and can be read by OCR", { skip: skip || (!await rsvg.available() && "no rsvg-convert") }, async () => {
  await using t = await setup();
  const path = t.dir + "/svg";
  await fs.write(path, svg('<rect width="64" height="32" fill="red"/>'));
  for (const [fmt, mime] of [["png", "image/png"], ["jpg", "image/jpeg"], ["avif", "image/avif"]] as const) {
    if (fmt === "avif" && !await magick.avifSupported()) continue;
    const res = await t.tf.transform(path, { w: 40, fmt }, "image/svg+xml");
    assertEquals([fmt, res.error, res.mime, await magick.identify(res.path, "%wx%h")], [fmt, undefined, mime, "40x20"]);
  }
  assertEquals((await t.tf.transform(path, { w: 40 }, "image/svg+xml")).mime, "image/svg+xml");

  let got = "";
  t.tf.registerOcrEngine({ name: "fake", priority: 9, available: () => true, ocr: (_path, mime) => (got = mime, Promise.resolve("text")) });
  assertEquals((await t.tf.transform(path, { fmt: "md" }, "image/svg+xml")).mime, "text/markdown");
  assertEquals(got, "image/png");
});

/** A camera's note in a JPEG (Exif orientation 6): the left side belongs on top. */
const EXIF = Uint8Array.fromHex("ffe100224578696600004d4d002a00000008000101120003000000010006000000000000");

test("magick: a photo lying on its side is turned upright, scaled or cropped", { skip }, async () => {
  await using t = await setup();
  await magick.run(t.dir + "/base", ["-resize", "64x32!", "-fill", "red", "-draw", "rectangle 0,0 31,31", "-fill", "blue", "-draw", "rectangle 32,0 63,31"], t.dir + "/flat.jpg");
  const jpg = await fs.bytes(t.dir + "/flat.jpg");
  await fs.write(t.dir + "/photo", new Uint8Array([...jpg.slice(0, 2), ...EXIF, ...jpg.slice(2)]));
  for (const [options, size] of [[{ w: 16 }, "16x32"], [{ w: 16, h: 16, vpos: 0 }, "16x16"], [{ q: 50 }, "32x64"]] as const) {
    const res = await t.tf.transform(t.dir + "/photo", { ...options, fmt: "png" }, "image/jpeg");
    assertEquals([size, res.error, await magick.identify(res.path, "%wx%h")], [size, undefined, size]);
    assertEquals([size, await magick.identify(res.path, "%[fx:u.p{8,2}.r>u.p{8,2}.b]")], [size, "1"]); // red on top
  }
});

test("magick: a transparent image stays one where the browser takes no AVIF", { skip }, async () => {
  await using t = await setup();
  await magick.run(t.dir + "/base", ["-alpha", "set", "-channel", "A", "-evaluate", "set", "50%", "-resize", "64x32!"], t.dir + "/clear.png");
  assertEquals((await t.tf.transform(t.dir + "/clear.png", { w: 20 }, "image/png", "image/jpeg,image/png")).mime, "image/png");
});

test("transform: sizes beyond the limits and between whole pixels are no variants of their own", { skip }, async () => {
  await using t = await setup();
  await magick.run(t.dir + "/base", ["-resize", "64x32!"], t.dir + "/src.png");
  const key = async (options: TransformOptions) => {
    const res = await t.tf.transform(t.dir + "/src.png", { fmt: "png", ...options }, "image/png");
    assertEquals(res.error, undefined);
    return res.key;
  };
  assertEquals(await key({ w: 20.001, q: 80.2 }), await key({ w: 20, q: 80 }));
  assertEquals(await key({ w: 1e9 }), await key({ w: 9000 }));
  assertEquals(await key({ w: 10, dpr: 1e6 }), await key({ w: 30 }));
  assertEquals(await key({ w: 20, dpr: 1.25 }), await key({ w: 25 }));
  // zoomed in without end: only the part that shows is enlarged
  const res = await t.tf.transform(t.dir + "/src.png", { w: 20, h: 10, zoom: 1e-9, fmt: "png" }, "image/png");
  assertEquals([res.error, await magick.identify(res.path, "%wx%h")], [undefined, "20x10"]);
});

test("magick: the head of a file tells its size and orientation, transparency needs the pixels", { skip }, async () => {
  await using t = await setup();
  await magick.run(t.dir + "/base", ["-alpha", "set", "-channel", "A", "-evaluate", "set", "50%", "-resize", "64x32!"], t.dir + "/clear.png");
  assertEquals((await magick.identify(t.dir + "/clear.png", "%wx%h %[orientation]")).split(" ")[0], "64x32");
  assertEquals(["True", "Blend"].includes(await magick.identify(t.dir + "/clear.png", "%A")), true);
  await magick.run(t.dir + "/base", ["-resize", "64x32!"], t.dir + "/flat.jpg");
  const jpg = await fs.bytes(t.dir + "/flat.jpg");
  await fs.write(t.dir + "/photo", new Uint8Array([...jpg.slice(0, 2), ...EXIF, ...jpg.slice(2)]));
  assertEquals(await magick.identify(t.dir + "/photo", "%wx%h %[orientation]"), "64x32 RightTop");
});
