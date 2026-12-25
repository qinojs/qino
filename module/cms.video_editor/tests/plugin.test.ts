// deno-lint-ignore-file no-explicit-any
import { test } from "node:test";
import { assert, assertEquals } from "@qino/qino/tests";

import { api, dbSchema } from "../plugin.ts";
import manifest from "../manifest.json" with { type: "json" };
import { buildFilter } from "../pub/compositor.mjs";
import { needsGpuPass } from "../pub/gl-filter.mjs";
import { crossOutgoing, evaluateTransform, ProjectModel } from "../pub/model.mjs";

import type { ApiNode } from "@qino/qino";

const { name, dependencies } = manifest;

test("cms.video_editor: module metadata and schema are wired", () => {
  assertEquals(name, "cms.video_editor");
  assertEquals(dependencies, ["cms", "cms.versions", "uncdn", "u2"]);
  const file = dbSchema.properties.file.additionalProperties.properties;
  assertEquals(file.video_project.type, "string");
});

test("cms.video_editor: api exposes project/media/history/restore endpoints", () => {
  assertEquals(typeof (api.project[":file"] as ApiNode).get!.execute, "function");
  assertEquals(typeof (api.project[":file"] as ApiNode).put!.execute, "function");
  assertEquals(typeof (api.media[":file"] as ApiNode).get!.execute, "function");
  assertEquals(typeof (api.history[":file"] as ApiNode).get!.execute, "function");
  assertEquals(typeof (api.restore[":file"] as ApiNode).post!.execute, "function");
});

test("cms.video_editor: ProjectModel supports add, split, trim, ripple delete, snap, undo/redo and serialization", () => {
  const model: any = new ProjectModel();
  const vTrack = model.tracks.find((t: any) => t.kind === "video");
  assert(vTrack);

  const media = model.addMedia({ fileId: 42, name: "demo.mp4", mime: "video/mp4", kind: "video", url: "blob:local", duration: 10 });
  const clip = model.addClip(vTrack.id, { mediaId: media.id, name: "demo.mp4", kind: "video", start: 0, duration: 10, sourceDuration: 10 });
  assertEquals(model.duration, 10);

  // Split at 4s → two clips (0..4 and 4..10) with preserved source offset
  const right = model.splitClip(clip.id, 4);
  assert(right);
  assertEquals(vTrack.clips.length, 2);
  assertEquals(vTrack.clips[0].duration, 4);
  assertEquals(vTrack.clips[1].start, 4);
  assertEquals(vTrack.clips[1].offset, 4);
  assertEquals(vTrack.clips[1].duration, 6);

  // Trim right clip's left edge from 4s to 5s
  model.trimClip(right.id, "left", 5);
  assertEquals(vTrack.clips[1].start, 5);
  assertEquals(vTrack.clips[1].offset, 5);
  assertEquals(vTrack.clips[1].duration, 5);

  // Snap near clip edge (4.05s snaps to 4.0s)
  assertEquals(model.snapTime(4.05, 9, right.id, 0.15), 4);

  // Ripple delete removes first clip and pulls second clip back by 4s (5 → 1)
  model.deleteClip(vTrack.clips[0].id, true);
  assertEquals(vTrack.clips.length, 1);
  assertEquals(vTrack.clips[0].start, 1);

  // Undo restores pre-ripple state, Redo re-applies it
  model.undo();
  assertEquals(model.tracks.find((t: any) => t.kind === "video").clips.length, 2);
  model.redo();
  assertEquals(model.tracks.find((t: any) => t.kind === "video").clips.length, 1);

  // Serialization strips transient blob: URLs while preserving fileId
  const json = model.toJSON();
  assertEquals(json.media[0].fileId, 42);
  assertEquals(json.media[0].url, "");
});

test("cms.video_editor: keyframes interpolate smoothly and partition on split", () => {
  const model: any = new ProjectModel();
  const vTrack = model.tracks.find((t: any) => t.kind === "video");
  const clip = model.addClip(vTrack.id, { name: "anim", kind: "video", start: 0, duration: 10, sourceDuration: 10 });

  model.setKeyframe(clip.id, "opacity", 0, 0, "linear");
  model.setKeyframe(clip.id, "opacity", 4, 1, "linear");
  model.setKeyframe(clip.id, "scale", 8, 2, "linear");

  assertEquals(evaluateTransform(clip, 0).opacity, 0);
  assertEquals(evaluateTransform(clip, 2).opacity, 0.5);
  assertEquals(evaluateTransform(clip, 4).opacity, 1);

  // Split at 5s partitions keyframes (opacity stays left, scale moves right shifted by -5s)
  const right = model.splitClip(clip.id, 5);
  assertEquals(vTrack.clips[0].keyframes.opacity.length, 2);
  assertEquals(vTrack.clips[0].keyframes.scale, undefined);
  assertEquals(right.keyframes.scale[0].t, 3);
  assertEquals(right.keyframes.scale[0].v, 2);
});

test("cms.video_editor: cut transitions link adjacent clips", () => {
  const model: any = new ProjectModel();
  const vTrack = model.tracks.find((t: any) => t.kind === "video");
  const a = model.addClip(vTrack.id, { name: "a", kind: "video", start: 0, duration: 4, sourceDuration: 4 });
  const b = model.addClip(vTrack.id, { name: "b", kind: "video", start: 4, duration: 4, sourceDuration: 4 });

  model.setCutTransition(b.id, "push-left", 0.8);
  assertEquals(b.transitionIn.type, "push-left");
  assertEquals(b.transitionIn.cross, true);
  assertEquals(crossOutgoing(vTrack, b, 4.3)?.id, a.id);
  assertEquals(crossOutgoing(vTrack, b, 5.5), null);
});

test("cms.video_editor: changing clip speed rescales duration and keyframes proportionally", () => {
  const model: any = new ProjectModel();
  const vTrack = model.tracks.find((t: any) => t.kind === "video");
  const clip = model.addClip(vTrack.id, { name: "v", kind: "video", start: 0, duration: 10, sourceDuration: 10 });
  model.setKeyframe(clip.id, "opacity", 4, 0.5, "linear");

  model.updateClip(clip.id, { speed: 2 });
  assertEquals(clip.speed, 2);
  assertEquals(clip.duration, 5);
  assertEquals(clip.keyframes.opacity[0].t, 2);

  model.updateClip(clip.id, { speed: 0.5 });
  assertEquals(clip.speed, 0.5);
  assertEquals(clip.duration, 20);
  assertEquals(clip.keyframes.opacity[0].t, 8);

  // Manual duration cannot exceed remaining source media length
  model.updateClip(clip.id, { duration: 999 });
  assertEquals(clip.duration, 20);
});

test("cms.video_editor: In/Out markers stay ordered and incompatible track drops stay on source track", () => {
  const model: any = new ProjectModel();
  model.updateSettings({ inPoint: 3 });
  model.updateSettings({ outPoint: 1 }); // out <= in clears inPoint
  assertEquals(model.settings.inPoint, null);
  assertEquals(model.settings.outPoint, 1);

  const vTrack = model.tracks.find((t: any) => t.kind === "video");
  const aTrack = model.tracks.find((t: any) => t.kind === "audio");
  const clip = model.addClip(vTrack.id, { name: "v", kind: "video", start: 0, duration: 4, sourceDuration: 4 });
  assertEquals(model.moveClip(clip.id, aTrack.id, 1), vTrack.id);
});

test("cms.video_editor: detachAudio extracts audio clip and mutes video clip", () => {
  const model: any = new ProjectModel();
  const vTrack = model.tracks.find((t: any) => t.kind === "video");
  const aTrack = model.tracks.find((t: any) => t.kind === "audio");
  const m = model.addMedia({ name: "v.mp4", mime: "video/mp4", kind: "video", url: "", duration: 6 });
  const v = model.addClip(vTrack.id, { mediaId: m.id, name: "v.mp4", kind: "video", start: 1, duration: 5, sourceDuration: 6, volume: 0.8 });

  const a = model.detachAudio(v.id);
  assert(a);
  assertEquals(aTrack.clips.length, 1);
  assertEquals(a.kind, "audio");
  assertEquals(a.start, 1);
  assertEquals(a.duration, 5);
  assertEquals(a.volume, 0.8);
  assertEquals(vTrack.clips[0].volume, 0);
});

test("cms.video_editor: needsGpuPass detects color grading and chroma key", () => {
  assertEquals(needsGpuPass({ brightness: 100, contrast: 100, saturation: 100, hue: 0, temperature: 0, tint: 0, sharpen: 0, blur: 0, vignette: 0 }, { enabled: false }), false);
  assertEquals(needsGpuPass({ temperature: 20 }, { enabled: false }), true);
  assertEquals(needsGpuPass({}, { enabled: true }), true);
});

test("cms.video_editor: compositor buildFilter emits only non-default filters", () => {
  assertEquals(buildFilter({ brightness: 100, contrast: 100, saturation: 100, hue: 0, blur: 0 }), "");
  assertEquals(
    buildFilter({ brightness: 96, contrast: 118, saturation: 0, hue: -4, blur: 2 }),
    "brightness(96%) contrast(118%) saturate(0%) hue-rotate(-4deg) blur(2px)",
  );
});

test("cms.video_editor: a gesture is one undo step, a mere click none", () => {
  const model = new ProjectModel();
  model.beginBatch();
  model.endBatch();
  assertEquals([model.canUndo, model.dirty, model.inBatch], [false, false, false]);
  const { id, volume } = model.tracks[1];
  model.beginBatch();
  for (const v of [.2, .4]) model.updateTrack(id, { volume: v });
  model.endBatch();
  model.undo();
  assertEquals([model.tracks[1].volume, model.canUndo], [volume, false]);
});
