// deno-lint-ignore-file no-explicit-any
import { errMsg, safeFetch, unixTime } from "@qino/qino";
import * as ai from "@qino/qino/ai";

import type { App } from "@qino/qino";
import type { Meter } from "./meter.ts";

/** A request that can't be served as it is. */
export class BadRequest extends Error {}

type Job = { app: App; body: any; meter: Meter; signal: AbortSignal };

const DATA_URL = /^data:([^;,]+);base64,(.*)$/s;
const NO_STORE = { "cache-control": "no-store" };
const answer = (data: unknown) => Response.json(data, { headers: NO_STORE });
const id = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
const opts = ({ body, signal }: Job): ai.Opts => ({ model: body.model ? String(body.model) : undefined, signal });
const list = (value: unknown, name: string): any[] => {
  if (!Array.isArray(value) || !value.length) throw new BadRequest(`${name}: a list is needed`);
  return value;
};
const string = (value: unknown, name: string) => {
  if (typeof value !== "string" || !value) throw new BadRequest(`${name}: a text is needed`);
  return value;
};
const json = (value: string) => { try { return JSON.parse(value); } catch { return value; } };

// ─── Chat ───────────────────────────────────────────────────────────────────

function content(value: unknown): string | ai.Part[] {
  if (value == null) return "";
  if (!Array.isArray(value)) return String(value);
  return value.map((p): ai.Part => {
    if (p?.type === "text") return { type: "text", text: String(p.text) };
    if (p?.type === "image_url") return { type: "image", url: String(p.image_url?.url ?? p.image_url) };
    throw new BadRequest(`content: "${p?.type}" is not supported`);
  });
}
const plain = (value: unknown) => {
  const parts = content(value);
  return typeof parts === "string" ? parts : parts.map((p) => p.type === "text" ? p.text : "").join("");
};

function message(m: any): ai.Message {
  switch (m?.role) {
    case "system": case "developer": return { role: "system", content: content(m.content) };
    case "user": return { role: "user", content: content(m.content) };
    case "tool": return { role: "tool", id: String(m.tool_call_id), content: content(m.content) };
    case "assistant": return {
      role: "assistant", content: plain(m.content),
      ...m.tool_calls?.length && { toolCalls: m.tool_calls.map((tc: any) => ({
        id: String(tc.id), name: String(tc.function?.name), args: json(tc.function?.arguments || "{}"),
        ...tc.extra_content && { extra_content: tc.extra_content },
      })) },
    };
  }
  throw new BadRequest(`messages: unknown role "${m?.role}"`);
}

type Done = { message: Record<string, unknown>; finish: string; model: string };

async function complete(job: Job, onText?: (delta: string) => void): Promise<Done> {
  const { app, body } = job, format = body.response_format;
  const input = {
    messages: list(body.messages, "messages").map(message),
    temperature: body.temperature ?? undefined,
    maxTokens: body.max_completion_tokens ?? body.max_tokens ?? undefined,
    cache: body.cache_control ? true : undefined,
  };
  if (format && format.type !== "text") {
    if (format.type !== "json_schema" && format.type !== "json_object") throw new BadRequest(`response_format: "${format.type}" is not supported`);
    if (body.tools?.length) throw new BadRequest("response_format and tools don't go together");
    const value = JSON.stringify(await ai.structured(app, { ...input, schema: format.json_schema?.schema ?? { type: "object" } }, opts(job)));
    onText?.(value);
    return { message: { role: "assistant", content: value }, finish: "stop", model: String(body.model ?? "") };
  }
  const tools = body.tools?.map(({ function: f }: any) => ({ name: f.name, description: f.description, parameters: f.parameters }));
  const { text, toolCalls, truncated, model } = await ai.text(app, { ...input, tools, onText }, opts(job));
  const tool_calls = toolCalls.map(({ id, name, args, extra_content }, index) => ({
    index, id, type: "function", function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) }, ...extra_content && { extra_content },
  }));
  return {
    message: { role: "assistant", content: text, ...tool_calls.length && { tool_calls } },
    finish: truncated ? "length" : tool_calls.length ? "tool_calls" : "stop", model,
  };
}

const tokens = async (meter: Meter) => {
  const { input, output } = await meter.usage();
  return { prompt_tokens: input, completion_tokens: output, total_tokens: input + output };
};

async function chat(job: Job): Promise<Response> {
  const base = { id: id("chatcmpl"), created: unixTime() };
  if (job.body.stream) return stream(job, base);
  const { message, finish, model } = await complete(job);
  return answer({ ...base, object: "chat.completion", model, choices: [{ index: 0, message, finish_reason: finish }], usage: await tokens(job.meter) });
}

const ENC = new TextEncoder();
/** The stream opens with the first text, so what fails before still answers with its status. */
async function stream(job: Job, base: Record<string, unknown>): Promise<Response> {
  const gone = new AbortController(), started = Promise.withResolvers<void>();
  let out!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (c) => { out = c; }, cancel: () => gone.abort() });
  const raw = (data: string) => gone.signal.aborted || out.enqueue(ENC.encode(`data: ${data}\n\n`));
  const send = (choices: unknown[], more?: Record<string, unknown>) =>
    raw(JSON.stringify({ ...base, object: "chat.completion.chunk", model: job.body.model, choices, ...more }));
  const delta = (delta: unknown, finish_reason: string | null = null) => send([{ index: 0, delta, finish_reason }]);
  const end = () => gone.signal.aborted || out.close();

  complete({ ...job, signal: AbortSignal.any([job.signal, gone.signal]) }, (text) => {
    delta({ content: text });
    started.resolve();
  }).then(async ({ message, finish }) => {
    delta(message.tool_calls ? { tool_calls: message.tool_calls } : {}, finish);
    started.resolve();
    send([], { usage: await tokens(job.meter) });
    raw("[DONE]");
    end();
  }).catch((e) => {
    started.reject(e); // without effect once it started; then the stream ends without [DONE]
    raw(JSON.stringify({ error: { message: e.message, code: 502 } }));
    end();
  });
  await started.promise;
  return new Response(body, { headers: { ...NO_STORE, "content-type": "text/event-stream; charset=utf-8", "x-accel-buffering": "no" } });
}

// ─── The others ─────────────────────────────────────────────────────────────

/** Vectors of different models don't mix: the model has to be one that is here, none is chosen. */
async function embeddings(job: Job) {
  const { body } = job, model = string(body.model, "model");
  const texts = typeof body.input === "string" ? [body.input] : list(body.input, "input").map((t) => string(t, "input"));
  const vectors = await ai.embed(job.app, { texts }, opts(job));
  return answer({ object: "list", model, data: vectors.map((embedding, index) => ({ object: "embedding", index, embedding })), usage: await tokens(job.meter) });
}

async function images(job: Job) {
  const { prompt, size, n } = job.body;
  const urls = await ai.image(job.app, { prompt: string(prompt, "prompt"), size, n }, opts(job));
  return answer({ created: unixTime(), data: urls.map((url) => {
    const [, media_type, b64_json] = url.match(DATA_URL) ?? [];
    return b64_json ? { b64_json, media_type } : { url };
  }) });
}

async function speech(job: Job) {
  const { input, voice, response_format } = job.body;
  const url = await ai.speak(job.app, { text: string(input, "input"), voice, format: response_format }, opts(job));
  const [, type, bytes] = url.match(DATA_URL) ?? [];
  if (!bytes) throw new ai.AiError("No audio in the answer");
  return new Response(Uint8Array.fromBase64(bytes), { headers: { ...NO_STORE, "content-type": type } });
}

async function transcriptions(job: Job) {
  const { file, language } = job.body;
  if (!(file instanceof File)) throw new BadRequest("file: a file is needed");
  const { text, segments, language: heard } = await ai.transcribe(job.app, { file, language }, opts(job));
  return answer({ text, language: heard, segments, duration: (await job.meter.usage()).input });
}

/** The System One decision protocol. */
async function decisions(job: Job) {
  const { state, questions } = job.body;
  const asked = Object.entries<any>(questions ?? {});
  if (!asked.length) throw new BadRequest("questions: at least one is needed");
  const unknown = asked.find(([, q]) => q?.type !== "noul" && !(q?.type === "choice" && q.criteria));
  if (unknown) throw new BadRequest(`questions: "${unknown[0]}" is neither a choice nor a noul`);
  const answers = await ai.decide(job.app, {
    content: content(state),
    questions: Object.fromEntries(asked.map(([name, q]) => [name, { question: q.instructions, options: q.type === "choice" ? q.criteria : undefined }])),
  }, opts(job));
  const { input, output } = await job.meter.usage();
  return answer({
    answers: Object.fromEntries(asked.map(([name, { type }]) => [name, type === "noul" ? { type, noul: answers[name].probabilities.yes } : { type, ...answers[name] }])),
    usage: { input_tokens: input, output_tokens: output },
  });
}

/** DeepL's format, so its clients translate here, ai's own adapter among them. */
async function translate(job: Job) {
  const { text, target_lang, source_lang, tag_handling } = job.body;
  const texts = [text ?? []].flat().map((t) => string(t, "text"));
  if (!texts.length) throw new BadRequest("text: at least one is needed");
  const to = string(target_lang, "target_lang").toLowerCase(), from = source_lang ? String(source_lang).toLowerCase() : undefined;
  const out = await ai.translate(job.app, { text: texts, to, from, format: tag_handling === "html" ? "html" : undefined }, opts(job));
  return answer({ translations: out.map((text) => ({ text })) });
}

const MAX_PAGE = 5 * 1024 * 1024;

/** A page or picture on the web, for clients that reach no more than this proxy. Never from our own network. */
async function web({ body, signal }: Job) {
  const url = string(body.url, "url");
  try {
    const res = await safeFetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]), headers: { accept: "text/html,image/*;q=.9" } });
    const type = res.headers.get("content-type") ?? "";
    const refuse = async (why: string) => { await res.body?.cancel(); throw new Error(why); };
    if (!res.ok) await refuse(`HTTP ${res.status}`);
    if (!/^(text\/html|application\/xhtml|image\/)/i.test(type)) await refuse(`neither a page nor a picture: ${type}`);
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of res.body ?? []) {
      if ((size += part.length) > MAX_PAGE) throw new Error("too large");
      parts.push(part);
    }
    return new Response(new Blob(parts as BlobPart[]), { headers: { ...NO_STORE, "content-type": type } });
  } catch (e) { throw new BadRequest(`${url}: ${errMsg(e)}`); }
}

/** What can be called, by path: OpenAI's, OpenRouter's `images`, the decision protocol's two names DeepL's `translate`, and `web`. */
export const answers: Record<string, (job: Job) => Promise<Response>> = {
  "chat/completions": chat,
  embeddings,
  images,
  "images/generations": images,
  "audio/speech": speech,
  "audio/transcriptions": transcriptions,
  systemone: decisions,
  decisions,
  translate,
  web,
};
