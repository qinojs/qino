import { test } from "node:test";
import { bildJsonItem } from "@qino/qino";
import { assert, assertEquals, assertStringIncludes, fakeT } from "@qino/qino/tests";

import { nearRatio, videoEmbed } from "../mod.ts";
import { cms } from "../plugin.ts";

const YT = "https://youtu.be/dQw4w9WgXcQ";

test("cms.cont.video.embed: reads the links of both providers", () => {
  const id = (link: string) => videoEmbed(link)?.src.match(/(?:embed|video)\/([^?]+)/)?.[1];
  for (const link of [YT, "youtu.be/dQw4w9WgXcQ?si=x", "https://www.youtube.com/watch?list=PL1&v=dQw4w9WgXcQ", "https://m.youtube.com/shorts/dQw4w9WgXcQ",
    "https://www.youtube.com/live/dQw4w9WgXcQ", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"]) assertEquals(id(link), "dQw4w9WgXcQ", link);
  for (const link of ["https://vimeo.com/123456789", "https://player.vimeo.com/video/123456789", "https://vimeo.com/channels/staffpicks/123456789",
    "https://vimeo.com/showcase/77/video/123456789"]) assertEquals(id(link), "123456789", link);
  for (const link of [undefined, "", "-", "https://www.youtube.com/@qino", "https://vimeo.com/about", "https://notyoutube.com/watch?v=dQw4w9WgXcQ",
    "javascript://youtube.com/embed/dQw4w9WgXcQ"]) assertEquals(videoEmbed(link), undefined, link);
});

test("cms.cont.video.embed: start time, unlisted videos and each provider's words", () => {
  assertStringIncludes(videoEmbed(YT + "?t=1m30s")!.src, "start=90");
  assertStringIncludes(videoEmbed("https://vimeo.com/1#t=90s")!.src, "#t=90s");
  assertStringIncludes(videoEmbed("https://vimeo.com/433983829/a068371111")!.src, "h=a068371111");
  assertStringIncludes(videoEmbed(YT, { loop: true, muted: true })!.src, "loop=1&controls=1&mute=1&playsinline=1&rel=0&playlist=dQw4w9WgXcQ");
  assertStringIncludes(videoEmbed("https://vimeo.com/1", { loop: true, muted: true, controls: false })!.src, "loop=1&controls=0&muted=1");
});

test("cms.cont.video.embed: a rounded format is the known one, any other stays", () => {
  assertEquals([200 / 113, 426 / 240, 200 / 150, 113 / 200, 2].map(nearRatio), ["16/9", "16/9", "4/3", "9/16", "2"]);
});

/** Renders with the provider answering `reply`; `asked` are the questions it got. */
const render = async (values: Record<string, unknown>, edit = false, reply: unknown = { width: 200, height: 150, title: "Its title" }) => {
  const settings = bildJsonItem(JSON.stringify(values), () => {}).proxy;
  const asked: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = ((url: string) => { asked.push(url); return Promise.resolve(Response.json(reply)); }) as typeof fetch;
  const csp: Record<string, boolean> = {};
  const node = {
    app: { t: fakeT },
    edit: () => edit,
    showTitle: () => Promise.resolve({ plain: () => values.nodeTitle ?? "" }),
    settings,
  };
  try {
    const out = String(await cms.node.render(node as never, { ctx: { res: { csp: { "frame-src": csp } } } } as never));
    await new Promise((r) => setTimeout(r)); // what runs on after the answer
    return { out, asked, settings, csp: Object.keys(csp) };
  } finally { globalThis.fetch = original; }
};

test("cms.cont.video.embed: the player waits in a template for the click", async () => {
  const { out, csp } = await render({ url: YT, consent: true, autoplay: true, nodeTitle: "A & B" });
  assert(out.indexOf("<iframe") > out.indexOf("<template>"));
  assertStringIncludes(out, 'title="A &amp; B"');
  assertStringIncludes(out, "autoplay=1");
  assertStringIncludes(out, "mute=0"); // started by a click: with sound
  assertEquals(csp, ["https://www.youtube-nocookie.com"]);
});

test("cms.cont.video.embed: without consent the player is there, autoplay with sound unless muted", async () => {
  assertStringIncludes((await render({ url: YT })).out, "autoplay=0");
  const { out } = await render({ url: YT, autoplay: true, ratio: "9/16" });
  assert(!out.includes("<template>"));
  assertStringIncludes(out, "autoplay=1");
  assertStringIncludes(out, "mute=0");
  assertStringIncludes((await render({ url: YT, autoplay: true, muted: true })).out, "mute=1");
  assertStringIncludes(out, "--ratio:9/16");
});

test("cms.cont.video.embed: without a video only editors see a hint", async () => {
  const { out, csp, asked } = await render({ url: "https://example.com" });
  assertEquals([out, csp, asked], ["<div></div>", [], []]);
  assertStringIncludes((await render({}, true)).out, "Paste the link");
});

test("cms.cont.video.embed: format and title are asked once per link, a visitor does not wait", async () => {
  const first = await render({ url: YT });
  assertStringIncludes(first.out, "--ratio:16/9");
  assertEquals(first.asked, ["https://www.youtube.com/oembed?url=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ"]);
  assertEquals([first.settings.info.ratio(), first.settings.info.title()], ["4/3", "Its title"]);

  const info = { link: YT, ratio: "4/3", title: "Its title" };
  const next = await render({ url: YT, info });
  assertEquals(next.asked, []);
  assertStringIncludes(next.out, "--ratio:4/3");
  assertStringIncludes(next.out, 'title="Its title"');
  assertEquals((await render({ url: "https://vimeo.com/1", info })).asked.length, 1); // another link

  assertStringIncludes((await render({ url: YT }, true)).out, "--ratio:4/3"); // an editor sees it at once
});

test("cms.cont.video.embed: only an editor repeats an unanswered question", async () => {
  const info = { link: YT, ratio: "", title: "" };
  assertEquals((await render({ url: YT, info })).asked, []);
  assertEquals((await render({ url: YT, info }, true, {})).asked.length, 1);
});
