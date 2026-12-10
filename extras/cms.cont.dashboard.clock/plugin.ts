import { html } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import type { Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

const settingsSchema = {
  properties: {
    seconds: { type: "boolean", default: false, description: "Show seconds." },
    timeZone: { type: "string", description: "IANA time zone (e.g. Europe/Zurich). Browser time zone by default." },
    title: { type: "string", description: "Heading of the tile." },
  },
};

function validTimeZone(tz?: string): string | undefined {
  if (!tz) return;
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: tz });
    return tz;
  } catch {
    return;
  }
}

/** Formats `date` into localized time and date strings; invalid time zones fall back to local. */
export function format(date: Date, lang?: string, { seconds = false, timeZone }: { seconds?: boolean; timeZone?: string } = {}) {
  const tz = validTimeZone(timeZone);
  const timeOpts: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}), timeZone: tz };
  const dateOpts: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: tz };
  return {
    time: new Intl.DateTimeFormat(lang, timeOpts).format(date),
    date: new Intl.DateTimeFormat(lang, dateOpts).format(date),
  };
}

function render(node: Node, { ctx }: { ctx: Ctx }) {
  u2.assets(ctx, ["class/card/card.css"]);
  const s = node.settings;
  const seconds = Boolean(s.seconds());
  const tz = validTimeZone(String(s.timeZone() || "").trim());
  const title = String(s.title() || "");
  const now = new Date();
  const { time, date } = format(now, ctx.lang, { seconds, timeZone: tz });
  return html`<article class=u2-card${seconds ? html` data-seconds` : ""}${tz ? html` data-tz=${tz}` : ""}>
    ${title ? html`<header class=-head>${title}</header>` : ""}
    <div class=-body>
      <time class=-time datetime=${now.toISOString()}>${time}</time>
      <div class=-date>${date}</div>
    </div>
  </article>`;
}

export const cms = {
  node: {
    render,
    settingsSchema,
    css: ["pub/main.css"],
    js: ["pub/main.js"],
  },
};
