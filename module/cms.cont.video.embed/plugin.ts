import { html } from "@qino/qino";

import { nearRatio, RATIOS, videoEmbed } from "./pub/embed.js";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    url: { type: "string", description: "Link of a YouTube or Vimeo video, as copied from the browser. A start time in it is kept." },
    ratio: { type: "string", enum: ["", ...RATIOS], default: "", description: "Width to height of the video, empty for its own." },
    consent: { type: "boolean", description: "Contacts the provider only once the visitor clicks." },
    controls: { type: "boolean", default: true, description: "Shows the player's controls. Vimeo hides them only if the plan of the video's owner allows it." },
    autoplay: { type: "boolean", description: "Starts by itself; browsers often block that unless `muted` is set. Needs `consent` off." },
    muted: { type: "boolean", description: "Plays without sound." },
    loop: { type: "boolean", description: "Starts again at the end." },
  },
};

/** What the provider tells about the video, kept in the settings: asked once per link. An unanswered
 *  question is kept too, only an editor's next look repeats it. */
async function ask(node: Node, { link, oembed }: { link: string; oembed: string }) {
  const info = await fetch(oembed, { signal: AbortSignal.timeout(4000) }).then((res) => res.json()).catch(() => null);
  const ratio = info?.width / info?.height;
  node.settings.info({ link, ratio: ratio > 0 && ratio < Infinity ? nearRatio(ratio) : "", title: info?.title ?? "" });
}

async function render(node: Node, { ctx }: { ctx: Ctx }) {
  const t = node.app.t.in("cms.cont.video.embed");
  const { settings } = node;
  const consent = !!settings.consent();
  const video = videoEmbed(settings.url(), {
    autoplay: consent || !!settings.autoplay(), // the click on our button is the one that starts it
    muted: !!settings.muted(),
    loop: !!settings.loop(),
    controls: settings.controls() !== false,
  });
  if (!video) return html.async`<div>${await node.edit() ? html.async`<p>${t`Paste the link of a YouTube or Vimeo video in the settings of this content.`}</p>` : ""}</div>`;

  const { provider, link, origin, src } = video;
  ctx.res.csp["frame-src"][origin] = true;

  const { info } = settings;
  const edit = await node.edit();
  if (info.link() !== link || edit && !info.ratio()) {
    const asked = ask(node, video);
    if (edit) await asked; // a visitor never waits for it
  }
  const title = (await node.showTitle()).plain() || info.title();
  const frame = html`<iframe src="${src}" title="${title || provider}" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" loading=lazy referrerpolicy=strict-origin-when-cross-origin></iframe>`;

  return html.async`<div style="--ratio:${settings.ratio() || info.ratio() || "16/9"}">${consent
    ? html.async`<div class=-ask>
    ${title ? html`<strong>${title}</strong>` : ""}
    <button type=button>${t`Play video`}</button>
    <small>${t`Loads the video from ${provider}, which then receives data such as your IP address.`}
      <a href="${link}" target=_blank rel=noopener>${t`Open on ${provider}`}</a></small>
    <template>${frame}</template>
  </div>`
    : frame}</div>`;
}

export const cms = {
  node: {
    render,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
    widget: "pub/widget.js",
    settingsSchema,
  },
};
