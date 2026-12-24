// URL of a dragged image/file from a DataTransfer, for all browser formats (firefox:
// x-moz-file-promise / x-moz-url, chrome: text/uri-list / text/html). null for local files.
export function dataTransferToUrl(dt) {
  const url = dt.getData("application/x-moz-file-promise-url")
    || dt.getData("text/html")?.match(/.*<img src="([^"]*)".*/)?.[1]
    || (dt.getData("url") || dt.getData("text/x-moz-url")?.split("\n")[0] || "").trim();
  return url.startsWith("file") ? null : url;
}
