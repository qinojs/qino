import { mimeType, readUploadFile } from "../fileStream.ts";
import { Output } from "../util.ts";

import type { UploadedFile } from "../fileStream.ts";

const NO_FILES = Object.freeze(Object.create(null));

/**
 * Parsed request body: fields right away, files written to disk on demand.
 * `body.value`: null (none/unknown), frozen record (form) or deep-frozen JSON.
 * `await body.files.name` writes that file to a tmp path.
 */
export class ReqBody {
  // deno-lint-ignore no-explicit-any
  #value: any = null;
  // deno-lint-ignore no-explicit-any
  get value(): any { return this.#value; }

  #files?: Record<string, Promise<UploadedFile> | undefined>;
  /** tmp files written so far — removed in Req.cleanup() */
  tmpPaths: string[] = [];
  #rawFiles?: Record<string, File>;
  #spooled?: Map<string, Promise<UploadedFile>>;
  #maxSize = 0; // set by parse(); only parse() can add files

  get files(): Record<string, Promise<UploadedFile> | undefined> {
    if (!this.#rawFiles) return NO_FILES;
    return this.#files ??= new Proxy(Object.create(null), {
      get: (_, key) => typeof key === "string" && this.#rawFiles![key] ? this.#spool(key) : undefined,
      has: (_, key) => typeof key === "string" && key in this.#rawFiles!,
      ownKeys: () => Object.keys(this.#rawFiles!),
      getOwnPropertyDescriptor: (_, key) => key in this.#rawFiles! ? { enumerable: true, configurable: true } : undefined,
      set: () => false,
    });
  }

  #spool(key: string) {
    return (this.#spooled ??= new Map()).getOrInsertComputed(key, () => {
      const p = readUploadFile(this.#rawFiles![key], { maxSize: this.#maxSize })
        .then((f) => (this.tmpPaths.push(f.tmpPath), f));
      p.catch(() => {}); // access without await must not cause an unhandled rejection
      return p;
    });
  }

  /** Wait for running writes, then return the tmp paths (for cleanup). */
  async settle(): Promise<string[]> {
    if (this.#spooled) await Promise.allSettled(this.#spooled.values());
    return this.tmpPaths;
  }

  static async parse(request: Request, opt: { maxSize: number }): Promise<ReqBody> {
    const body = new ReqBody();
    body.#maxSize = opt.maxSize;
    if (!request.body) return body;

    const type = mimeType(request.headers.get("content-type") ?? "");
    const isJson = type === "application/json" || type === "application/csp-report" || type.endsWith("+json");
    const isForm = type === "multipart/form-data" || type === "application/x-www-form-urlencoded";
    if (!isJson && !isForm) return body; // other bodies stay untouched, readable via req

    const lenHeader = request.headers.get("content-length");
    const len = lenHeader != null && /^\d+$/.test(lenHeader) ? Number(lenHeader) : null;
    if (len != null && len > opt.maxSize) throw new Output("Payload Too Large", { status: 413 });
    // without a valid content-length (chunked/bogus), read through a capped reader
    const src = len == null ? await cappedResponse(request, opt.maxSize) : null;

    const bad = () => { throw new Output("Bad Request", { status: 400 }); };
    if (isJson)
      body.#value = deepFreeze(await (src ?? request.clone()).json().catch(bad));
    else {
      const post: Record<string, string | string[]> = Object.create(null);
      for (const [key, value] of await (src ?? request.clone()).formData().catch(bad)) {
        if (value instanceof File) (body.#rawFiles ??= Object.create(null))[key] = value; // several per name: last wins
        else if (!(key in post)) post[key] = value;
        else if (Array.isArray(post[key])) post[key].push(value);
        else post[key] = [post[key], value];
      }
      for (const key in post) if (Array.isArray(post[key])) Object.freeze(post[key]);
      body.#value = Object.freeze(post);
    }
    return body;
  }
}

/** Buffer a cloned body with a size cap — for bodies without content-length. */
async function cappedResponse(request: Request, maxSize: number) {
  const chunks = [];
  let size = 0;
  const reader = request.clone().body!.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if ((size += value.length) > maxSize) {
      reader.cancel().catch(() => {}); // resolves only after the other tee branch ends — don't await
      throw new Output("Payload Too Large", { status: 413 });
    }
    chunks.push(value);
  }
  return new Response(new Blob(chunks), { headers: { "content-type": request.headers.get("content-type") ?? "" } });
}

// deno-lint-ignore no-explicit-any
function deepFreeze(v: any) {
  if (v && typeof v === "object") {
    for (const k in v) deepFreeze(v[k]);
    Object.freeze(v);
  }
  return v;
}
