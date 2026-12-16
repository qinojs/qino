import { extname } from "node:path";

import { mimeTypes } from "../deps.ts";
import { fs } from "./fs.ts";

/** A file as `Response`, like a static file server: 304 for a matching `If-None-Match` or
 *  `If-Modified-Since`, a single byte `Range` as 206/416, 404 if there is no file. `headers` are sent
 *  along; an ETag, Last-Modified or Content-Type in them replaces the default. */
export async function serveFile(req: Request, path: string, headers: Headers = new Headers()): Promise<Response> {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  }
  const info = await fs.stat(path);
  if (!info?.isFile) { evict(path); return new Response(null, { status: 404 }); }
  const { size, mtime } = info, ms = mtime?.getTime() ?? 0;

  const type = headers.get("Content-Type") || mimeTypes.contentType(extname(path));
  if (type) headers.set("Content-Type", type);
  let modified = headers.get("Last-Modified"), etag = headers.get("ETag");
  if (modified === null && mtime) headers.set("Last-Modified", modified = mtime.toUTCString());
  if (etag === null) headers.set("ETag", etag = `"${size.toString(36)}-${ms.toString(36)}"`);

  const inm = req.headers.get("If-None-Match");
  const ims = !inm && req.headers.get("If-Modified-Since");
  if (inm ? etagMatch(inm, etag) : ims && Date.parse(ims) >= Date.parse(modified!)) {
    return new Response(null, { status: 304, headers });
  }

  const send = async (status: number, range?: { start: number; end: number }) => {
    const body = req.method === "HEAD" ? null
      : !range && size <= MAX_FILE && fs.ttl() > 0 ? await readCached(path, size, ms)
      : await fs.stream(path, range).catch(() => undefined);
    if (body === undefined) return new Response(null, { status: 404 }); // gone since the stat
    // the size of what is streamed: the stream renewed the stat, the one above may be older
    const length = range ? range.end - range.start + 1
      : body instanceof Uint8Array ? body.byteLength
      : body ? (await fs.stat(path))?.size ?? size : size;
    headers.set("Content-Length", String(length));
    return new Response(body, { status, headers });
  };

  headers.set("Accept-Ranges", "bytes");
  const m = req.headers.get("Range")?.match(/^bytes=(\d*)-(\d*)$/); // multi-range unsupported
  if (!m || (!m[1] && !m[2])) return send(200);
  const ifRange = req.headers.get("If-Range"); // stale validator: send the whole file
  if (ifRange && ifRange !== etag && ifRange !== modified) return send(200);
  const start = m[1] ? Number(m[1]) : Math.max(size - Number(m[2]), 0); // `-n` = last n bytes
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start > end) {
    headers.set("Content-Range", `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  return send(206, { start, end });
}

const opaqueTag = (tag: string) => tag.startsWith("W/") ? tag.slice(2) : tag;

/** `If-None-Match` per RFC 9110: a list, `*`, and weak tags all match. */
function etagMatch(header: string, etag: string) {
  if (header === etag || header === "*") return true;
  if (!header.includes(",")) return opaqueTag(header) === opaqueTag(etag);
  return header.match(/"[^"]*"/g)?.includes(opaqueTag(etag)) ?? false;
}

// Small static files cached in RAM; above MIN_CACHE idle pressure ramps up toward MAX_CACHE.
const MAX_FILE = 256 * 1024, MIN_CACHE = 2 * 1024 * 1024, MAX_CACHE = 8 * 1024 * 1024, IDLE_MS = 10 * 60_000;
const cache = new Map<string, { bytes: Uint8Array<ArrayBuffer>; mtime: number; at: number }>();
let cacheBytes = 0;

function evict(path: string) {
  const hit = cache.get(path);
  if (hit) { cache.delete(path); cacheBytes -= hit.bytes.byteLength; }
}

function readCached(path: string, size: number, mtime: number) {
  const now = performance.now(), hit = cache.get(path);
  if (hit && hit.bytes.byteLength === size && hit.mtime === mtime) {
    hit.at = now;
    cache.delete(path); // map order = LRU eviction order
    cache.set(path, hit);
    return hit.bytes;
  }
  evict(path);
  return fs.bytes(path).then((bytes) => {
    if (bytes.byteLength <= MAX_FILE) {
      evict(path);
      for (const [k, v] of cache) {
        const pressure = (cacheBytes - MIN_CACHE) / (MAX_CACHE - MIN_CACHE);
        if ((pressure <= 0 || now - v.at < IDLE_MS * (1 - pressure)) && cacheBytes + bytes.byteLength <= MAX_CACHE) break;
        cache.delete(k); cacheBytes -= v.bytes.byteLength;
      }
      cache.set(path, { bytes, mtime, at: performance.now() });
      cacheBytes += bytes.byteLength;
    }
    return bytes;
  }, () => undefined);
}

/** Snapshot of the RAM file cache (for diagnostics). */
serveFile.cache = (): { bytes: number; max: number; files: { path: string; size: number; ageSec: number }[] } => ({
  bytes: cacheBytes,
  max: MAX_CACHE,
  files: [...cache].map(([path, v]) => ({ path, size: v.bytes.byteLength, ageSec: Math.round((performance.now() - v.at) / 1000) })),
});
