/* Reads a pasted video link; the server renders with it, the settings widget tells what it found. */

/** "90", "90s" or "1h2m3s" in seconds. */
const seconds = (time) => {
  const [, h, m, s] = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(time ?? "") ?? [];
  return (h | 0) * 3600 + (m | 0) * 60 + (s | 0);
};

export const RATIOS = ["16/9", "4/3", "1/1", "9/16"];

/** Width / height as one of RATIOS where it is only rounded (YouTube says 200 × 113), else the number itself. */
export const nearRatio = (ratio) => RATIOS.find((known) => {
  const [width, height] = known.split("/");
  return Math.abs(ratio * height / width - 1) < .01;
}) ?? String(ratio);

/** Provider, link, player address, oEmbed address (its facts as JSON) and start second of a YouTube or Vimeo link, undefined for any other.
 *  What to play how is said once, each provider gets it in its own words. */
export function videoEmbed(link, { autoplay = false, muted = false, loop = false, controls = true } = {}) {
  const text = String(link ?? "").trim();
  const url = URL.parse(text) ?? URL.parse("https://" + text);
  if (!url?.protocol.startsWith("http")) return;
  const { pathname, searchParams, href } = url;
  const host = url.hostname.replace(/^(www|m|player)\./, "");
  const flags = { autoplay: +autoplay, loop: +loop, controls: +controls };

  if (["youtube.com", "youtube-nocookie.com", "youtu.be"].includes(host)) {
    const id = searchParams.get("v") ?? pathname.match(host === "youtu.be" ? /^\/([^/]+)/ : /^\/(?:embed|shorts|live)\/([^/]+)/)?.[1];
    if (!/^[\w-]{11}$/.test(id ?? "")) return;
    const start = seconds(searchParams.get("t") ?? searchParams.get("start"));
    const params = new URLSearchParams({ ...flags, mute: +muted, playsinline: 1, rel: 0 });
    if (loop) params.set("playlist", id); // a single video only loops as a playlist of itself
    if (start) params.set("start", start);
    const end = seconds(searchParams.get("end"));
    if (end) params.set("end", end);
    const origin = "https://www.youtube-nocookie.com";
    // oEmbed knows no embed links, and a Short's format only by its own link
    const oembed = "https://www.youtube.com/oembed?url=" + encodeURIComponent(pathname.startsWith("/shorts/") ? href : "https://youtu.be/" + id);
    return { provider: "YouTube", link: href, origin, oembed, src: `${origin}/embed/${id}?${params}`, start };
  }

  if (host === "vimeo.com") {
    const [, id, hash = searchParams.get("h")] = pathname.match(/\/(\d+)(?:\/(\w+))?\/?$/) ?? [];
    if (!id) return;
    const start = seconds(new URLSearchParams(url.hash.slice(1)).get("t"));
    const params = new URLSearchParams({ ...flags, muted: +muted, dnt: 1 });
    if (hash) params.set("h", hash); // unlisted videos open only with it
    const origin = "https://player.vimeo.com";
    const oembed = "https://vimeo.com/api/oembed.json?url=" + encodeURIComponent(href);
    return { provider: "Vimeo", link: href, origin, oembed, src: `${origin}/video/${id}?${params}${start ? `#t=${start}s` : ""}`, start };
  }
}
