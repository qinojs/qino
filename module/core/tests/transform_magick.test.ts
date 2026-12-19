import { test } from "node:test";
import { fs } from "../lib/fs.ts";
import { assertEquals, assertRejects } from "./deps.ts";
import { FileTransformer } from "../lib/transform/FileTransformer.ts";
import * as magick from "../lib/transform/magick.ts";
import * as rsvg from "../lib/transform/rsvg.ts";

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
