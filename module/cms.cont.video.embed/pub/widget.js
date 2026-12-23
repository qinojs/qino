/* Panel widget: the link and what was found in it, the format, how it plays. */
import { html } from "@qino/pub/html.js";
import { api } from "@qino/pub/api.js";
import { t as translate } from "@qino/pub/t.js";

import { bindSettings } from "@qino/m/cms/pub/js/cms.js";

import { RATIOS, videoEmbed } from "./embed.js";

const t = translate.in("cms.cont.video.embed");

export const lazy = true;
export const css = `
qcms-widget > .-videoEmbed {
  display:grid; gap:calc(var(--rem) * 1.2);
  & input[type=url] { display:block; width:100%; box-sizing:border-box; }
  & fieldset { margin:0; }
  & .-formats { display:flex; flex-wrap:wrap; align-items:end; gap:calc(var(--rem) * 1.4); }
  & .-formats label { display:grid; justify-items:center; gap:.4em; cursor:pointer; }
  & .-formats i { height:calc(var(--rem) * 2.6); border:1px solid; border-radius:.2em; opacity:.5; }
  & .-formats :checked ~ i { background:currentColor; opacity:1; }
  & .-checks label { display:block; }
}`;

export default async function (widget, { node, signal }) {
  const ref = api.cms.node(node.id);
  const settings = await ref.settings.get({}, { signal }) ?? {};
  const check = (name, label, on = settings[name]) => html.async`<label><input type=checkbox setting="${name}" ${on ? "checked" : ""}> ${label}</label>`;

  await widget.html`<div class=-videoEmbed>
    <div>
      <label>${t`Link of the video`}<input type=url setting=url value="${settings.url}" placeholder="https://youtu.be/…"></label>
      <output></output>
    </div>
    <fieldset><legend>${t`Format`}</legend><div class=-formats>
      ${["", ...RATIOS].map((ratio) => html.async`<label>
        <input type=radio name="ratio-${node.id}" setting=ratio value="${ratio}" ${ratio === (settings.ratio ?? "") ? "checked" : ""}>
        <i style="aspect-ratio:${ratio || settings.info?.ratio || "16/9"}"></i>${ratio.replace("/", ":") || t`Automatic`}
      </label>`)}
    </div></fieldset>
    <fieldset class=-checks><legend>${t`Playback`}</legend>
      ${check("consent", t`Load only after a click (privacy)`)}
      ${check("autoplay", t`Start immediately`)}
      ${check("muted", t`Without sound`)}
      <small class=-hint hidden>${t`Browsers often block videos that start with sound. Visitors then have to press play themselves.`}</small>
      ${check("loop", t`Repeat`)}
      ${check("controls", t`Show controls`, settings.controls ?? true)}
    </fieldset>
  </div>`;
  bindSettings(widget, ref);

  const field = (name) => widget.querySelector(`[setting=${name}]`);
  const update = async () => {
    const link = field("url").value.trim(), video = videoEmbed(link);
    const start = video?.start && new Date(video.start * 1000).toISOString().slice(video.start < 3600 ? 14 : 11, 19);
    const autoplay = field("autoplay");
    autoplay.disabled = field("consent").checked; // a video that waits for a click cannot start by itself
    widget.querySelector(".-hint").hidden = autoplay.disabled || !autoplay.checked || field("muted").checked;
    widget.querySelector("output").textContent = !link ? await t`YouTube or Vimeo, as copied from the browser.`
      : !video ? await t`This is not a link to a YouTube or Vimeo video.`
      : [start ? await t`${video.provider}, starts at ${start}` : video.provider,
        settings.info?.link === video.link && settings.info.title].filter(Boolean).join(" · ");
  };
  widget.on("input", update);
  widget.on("change", "[setting=url]", () => widget.reload()); // by now the server knows its format and title
  await update();
}
