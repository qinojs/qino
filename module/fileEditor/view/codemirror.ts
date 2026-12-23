import * as nodePath from "node:path";
// @ts-types="@types/mime-types"
import mimeTypes from "mime-types";
import { fs, html, getCtx } from "@qino/qino";
import * as u2 from "@qino/qino/u2";

export default async function codemirrorView(file: string): Promise<string> {
  const ctx = getCtx();
  const resHtml = ctx.res.html;

  u2.assets(ctx, ["css/norm/norm.css", "css/base/base.css"]);

  const { scripts, legacyScripts, styles } = resHtml;
  const { moduleUrl } = ctx.req;
  scripts.add(moduleUrl + "core/pub/js/c1.js");

  const CDN = "https://cdn.jsdelivr.net/npm/codemirror@5.65.5";
  const MIN = "min.";

  // declaring the source is what lets it load at all — and what uncdn proxies against
  ctx.res.csp["script-src"][CDN] = true;
  ctx.res.csp["style-src"][CDN] = true;

  styles.add(`${CDN}/lib/codemirror.${MIN}css`);
  styles.add(`${CDN}/theme/eclipse.${MIN}css`);

  legacyScripts.add(`${CDN}/lib/codemirror.${MIN}js`);

  legacyScripts.add(`${CDN}/addon/hint/show-hint.${MIN}js`);
  styles.add(`${CDN}/addon/hint/show-hint.${MIN}css`);
  legacyScripts.add(`${CDN}/addon/hint/javascript-hint.${MIN}js`);

  legacyScripts.add(`${CDN}/addon/scroll/annotatescrollbar.${MIN}js`);
  legacyScripts.add(`${CDN}/addon/search/matchesonscrollbar.${MIN}js`);
  legacyScripts.add(`${CDN}/addon/search/searchcursor.${MIN}js`);
  legacyScripts.add(`${CDN}/addon/search/match-highlighter.${MIN}js`);

  legacyScripts.add(`${CDN}/addon/fold/xml-fold.${MIN}js`);
  legacyScripts.add(`${CDN}/addon/edit/matchtags.${MIN}js`);

  legacyScripts.add(`${CDN}/addon/edit/trailingspace.${MIN}js`);

  legacyScripts.add(`${CDN}/mode/xml/xml.${MIN}js`);
  legacyScripts.add(`${CDN}/mode/javascript/javascript.${MIN}js`);
  legacyScripts.add(`${CDN}/mode/css/css.${MIN}js`);
  legacyScripts.add(`${CDN}/mode/clike/clike.${MIN}js`);
  legacyScripts.add(`${CDN}/mode/php/php.${MIN}js`);
  legacyScripts.add(`${CDN}/mode/htmlmixed/htmlmixed.${MIN}js`);

  legacyScripts.add(`${CDN}/keymap/sublime.${MIN}js`);

  scripts.add(moduleUrl + "fileEditor/pub/main.mjs");
  styles.add(moduleUrl + "fileEditor/pub/main.css");

  resHtml.title = nodePath.basename(file) + " | Editor";

  const mime = extToCodeMirrorMime(file.replace(/.*\.([^.]+)/, "$1"));

  const [isWritable, content] = await Promise.all([fs.writable(file), fs.text(file)]);

  return String(html`<button id=saveButton
    style="position:fixed;right:-1px;top:.625rem;z-index:10;padding:.625rem .75rem;display:none;background-image:linear-gradient(rgba(255,255,255,.5),rgba(205,205,205,.5))">
    ${isWritable ? "save" : "no write permission!"}
  </button>
  <div style="height:100%;width:100%">
    <textarea id=editor name="textareaContentCanBeCachedOnReload${Date.now()}" mime="${mime}"
      line="${ctx.req.query.line}" col="${ctx.req.query.col}" style="width:100%;height:100%">${content}</textarea>
  </div>`); // res.html.content is a plain string
}

function extToCodeMirrorMime(ext: string) {
  const overrides: Record<string, string> = {
    ts: "text/typescript",
    tsx: "text/typescript-jsx",
    mjs: "text/javascript",
    cjs: "text/javascript",
  };
  if (overrides[ext]) return overrides[ext];
  const type = mimeTypes.lookup(ext) || "application/octet-stream";
  if (type === "image/svg+xml") return "application/xml";
  return type.replace("application/x-javascript", "text/javascript");
}
