import { html, unixTime } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

import { walk } from "../mod.ts";

import type { HtmlString, Ctx } from "@qino/qino";
import type { Node } from "@qino/qino/cms";

export function list(node: Node, args: { ctx: Ctx; vars?: Record<string, unknown> }): Promise<HtmlString> {
  const t = node.app.t, ctx = args.ctx;
  return walk(node, args, async ({ page, access, lead }) => {
    // a row without read access shows "---" throughout: its contents need no walk
    const contsData = access > 0 ? await loopConts(page) : null;

    // Title cell
    let titleCell: HtmlString | Promise<HtmlString>;
    if (access < 1) {
      titleCell = html.async`<span style="flex:1; color:#bbb">(${t`no access`})</span>`;
    } else {
      const titleObj = await page.title();
      const titleLang = titleObj ? await titleObj.orFallback(ctx.lang) : null;
      const titleText = titleLang ? await titleLang.get() : "";
      const inputStyle = html.raw('style="flex:1; background:transparent; border:none; margin:0 .625rem 0 0; padding:0"');
      const edit = access < 2 ? html.raw("disabled") : html`cmstxt="${titleObj?.id ?? 0}"`;
      titleCell = html`<input value="${titleText}" ${inputStyle} ${edit}>`;
    }

    return html.async`
<tr${page.vs.type === "c" ? html.raw(' class=-isCont') : ''}>
  ${lead(html.async`${titleCell}
      <a style="vertical-align:middle" href="${page.url()}" title=open><u2-ico icon=open_in_new>↗</u2-ico></a>`)}
  <td>${renderOnlineStart(page, access)}
  <td>${renderOnlineEnd(page, access, contsData?.onlineEnd ?? 0)}
  <td>${renderAccess(page, access, contsData?.access ?? 0)}
  <td>${renderFlag("visible", page, access)}
  <td>${renderFlag("searchable", page, access)}
  <td><span>${page.vs.module}</span>`;
  });

  async function loopConts(page: Node) {
    const data = { onlineEnd: 0, access: 0 };
    for (const cont of await page.conts()) {
      const child = await loopConts(cont);
      data.onlineEnd += child.onlineEnd;
      data.access += child.access;
      if (cont.vs.online_end != null) data.onlineEnd++;
      if (cont.vs.access != null) data.access++;
    }
    return data;
  }

  function renderOnlineStart(subPage: Node, access: number) {
    if (access === 0) return "---";
    const onlineStart = subPage.vs.online_start;
    const ok = !onlineStart || Number(onlineStart) < unixTime();
    const date = onlineStart ? u2.el.time(onlineStart) : "---";
    return html`<span style="color:var(${ok ? "--green" : "--red"})${dim(access)}">${date}</span>`;
  }

  async function renderOnlineEnd(subPage: Node, access: number, numNotInherit: number) {
    if (access === 0) return "---";
    const onlineEnd = subPage.vs.online_end;
    const ts = onlineEnd == null ? null : Number(onlineEnd);
    const date = onlineEnd == null
      ? await t`inherited`
      : (ts === 0 ? await t`always` : u2.el.time(ts));

    const badge = notInheritBadge(numNotInherit, access, "&quot;online until&quot;");

    if (access <= 2) return html`<span style="color:var(--green)${dim(access)}">${date}</span>${badge}`;

    const now = unixTime();
    const endTs = Number(onlineEnd ?? 0);
    const maxSec = 60 * 60 * 24 * 7;
    const diff = Math.min(Math.max(endTs - now, 0), maxSec);
    const color = onlineEnd ? `color-mix(in oklab, var(--green) ${Math.round(100 * diff / maxSec)}%, var(--red))` : "var(--green)"; // red as the end nears
    return html`<span style="color:${color}">${date}</span>${badge}`;
  }

  async function renderAccess(subPage: Node, access: number, numNotInherit: number) {
    if (access === 0) return "---";
    const v = subPage.vs.access;
    const label = v == null ? await t`inherited` : (v ? await t`yes` : await t`no`);
    const badge = notInheritBadge(numNotInherit, access, "access");
    if (access <= 2) return html`<span style="color:var(--gray)">${label}</span>${badge}`;
    const color = v == null ? "var(--gray)" : (v ? "var(--green)" : "var(--red)");
    return html`<button class=u2-unstyle data-toggle=access data-pid="${subPage.id}" data-v="${v == null ? "" : v ? 1 : 0}" style="color:${color}">${label}</button>${badge}`;
  }

  /** Checkbox column for a boolean node flag ("visible" / "searchable"). */
  function renderFlag(flag: string, subPage: Node, access: number) {
    if (access === 0) return "---";
    return html`<input type=checkbox data-toggle=${flag} data-pid="${subPage.id}"${subPage.vs[flag] ? " checked" : ""}${access === 1 ? " disabled" : ""}>`;
  }
}

/** Read-only values are shown faded. */
const dim = (access: number) => access <= 2 ? "; opacity:.6" : "";

/** Warning badge counting contents that override an inherited value. */
function notInheritBadge(num: number, access: number, what: string) {
  if (!num || access <= 2) return "";
  return html` <span class=u2-badge title="Contents where ${html.raw(what)} is not inherited!" style="--color:var(--orange)">${num}</span>`;
}
