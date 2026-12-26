// A file must not make a converter open other files or addresses.
import { createServer } from "node:http";
import { test } from "node:test";
import { fs } from "../lib/fs.ts";
import { sys } from "../lib/sys.ts";
import { FileTransformer } from "../lib/transform/FileTransformer.ts";
import { assertEquals } from "./deps.ts";

import type { AddressInfo } from "node:net";

const { ffmpeg, pandoc } = FileTransformer.capabilities;

test("ffmpeg: a playlist posing as a video reaches nothing, videos still work", { skip: !await ffmpeg }, async () => {
  const hits: string[] = [];
  const server = createServer((req, res) => (hits.push(req.url!), res.end()));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo, dir = await fs.tempDir() + "/";
  const tf = FileTransformer.create({ cacheDir: dir + "cache/" });
  try {
    await fs.write(dir + "dash", `<?xml version="1.0"?><MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static" mediaPresentationDuration="PT1S" profiles="urn:mpeg:dash:profile:isoff-on-demand:2011"><Period><AdaptationSet mimeType="video/mp4"><Representation id="1" bandwidth="1"><BaseURL>http://127.0.0.1:${port}/x.mp4</BaseURL><SegmentBase indexRange="0-1"/></Representation></AdaptationSet></Period></MPD>`);
    assertEquals(!!(await tf.transform(dir + "dash", { frame: 1 }, "video/mp4")).error, true);
    assertEquals(hits, []);
    for (const [ext, mime] of [["mp4", "video/mp4"], ["webm", "video/webm"], ["avi", "video/x-msvideo"]]) {
      const { success } = await sys.command("ffmpeg", { args: ["-f", "lavfi", "-i", "color=red:s=16x16:d=0.2", "-y", dir + "v." + ext] });
      if (success) assertEquals((await tf.transform(dir + "v." + ext, { frame: 1 }, mime)).transformed, true, ext); // else built without that encoder
    }
  } finally {
    server.close();
    await fs.remove(dir, { recursive: true });
  }
});

test("pandoc: a document includes no other file", { skip: !await pandoc }, async () => {
  const dir = await fs.tempDir() + "/";
  const tf = FileTransformer.create({ cacheDir: dir + "cache/" });
  try {
    await fs.write(dir + "secret", "hidden");
    await fs.write(dir + "doc", `Title\n=====\n\n.. include:: ${dir}secret\n`);
    const result = await tf.transform(dir + "doc", { fmt: "md" }, "text/x-rst");
    assertEquals(result.transformed ? (await fs.text(result.path)).includes("hidden") : false, false);
    await fs.write(dir + "plain", "Title\n=====\n\nbody\n");
    assertEquals(await fs.text((await tf.transform(dir + "plain", { fmt: "md" }, "text/x-rst")).path), "# Title\n\nbody\n");
  } finally {
    await fs.remove(dir, { recursive: true });
  }
});
