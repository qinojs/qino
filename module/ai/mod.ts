import { request } from "./lib/request.ts";

import type { App, StandardSchema, Tool, Transcript } from "@qino/qino";
import type { Opts } from "./lib/request.ts";

export { AiError, candidates, request, resting } from "./lib/request.ts";
export { batch } from "./lib/batch.ts";
export { readSse } from "./lib/openai.ts";
export type { Adapter, Opts } from "./lib/request.ts";
export type { BatchAnswer, BatchApi, BatchInput, BatchItem } from "./lib/batch.ts";

/** Provider-neutral content. An image `url` may be a data URL. */
export type Part = { type: "text"; text: string } | { type: "image"; url: string };
type ToolCall = { id: string; name: string; args: unknown; extra_content?: Record<string, unknown> };
/** A `system` message amid the history is context given later: sent as the user's, marked. A tool's
 *  result with images goes to the model with them, where it takes them there, else right after. */
export type Message =
  | { role: "system" | "user"; content: string | Part[] }
  | { role: "assistant"; content: string; toolCalls?: ToolCall[] }
  | { role: "tool"; id: string; content: string | Part[] };

export type TextInput = {
  messages: Message[];
  /** Offered to the model; calling them is the caller's business. */
  tools?: Pick<Tool, "name" | "description" | "parameters">[];
  temperature?: number;
  maxTokens?: number;
  /** Keep the prompt in the provider's cache, where it caches only when asked: worth it when the same
   *  start is sent again soon (tool loops), else the cache write costs extra. */
  cache?: boolean;
  /** Streams the answer. Once text went out, a failure no longer falls back. */
  onText?: (delta: string) => void;
};
/** `truncated`: cut off at `maxTokens`; `model`: the one that answered, `modelProvider`: it at its
 *  provider (ai_model_provider). Usage and timing of every call: the `ai:call` event. */
export type TextOutput = {
  text: string;
  toolCalls: ToolCall[];
  truncated: boolean;
  model: string;
  modelProvider: number;
};
/** A Standard Schema (`s.object(…)`) validates the answer; a plain JSON Schema only shapes it. */
export type StructuredInput<T> = Omit<TextInput, "tools"> & { schema: StandardSchema<T> | Record<string, unknown> };
export type EmbedInput = ({ texts: string[]; images?: never } | { images: string[]; texts?: never }) & { purpose?: "index" | "query" };
export type TranslateInput = { text: string | string[]; to: string; from?: string; format?: "md" | "html" };
/** `image`: its URL, or a data URL. */
export type OcrInput = { image: string };
/** `lyrics` to sing, else the model writes its own or plays instrumental; `seconds`: the length. */
export type MusicInput = { prompt: string; lyrics?: string; seconds?: number };
/** A live talk: the media go straight between the browser and the provider, what is said and the tool
 *  calls come here. `sdp`: the browser's WebRTC offer; the answer's `sdp` goes back to it. */
export type LiveInput = {
  sdp: string;
  instructions?: string;
  tools?: Pick<Tool, "name" | "description" | "parameters">[];
  voice?: string;
  /** A tool the model calls: its result goes back to it. */
  onToolCall: (call: ToolCall) => Promise<string>;
  /** What was said and done, as it is done: the user's and the model's words as text, tool calls and results. */
  onMessage?: (message: Message) => unknown;
};
/** `close()` hangs up; `done` resolves once it ended, from either side. */
export type LiveOutput = { sdp: string; close: () => Promise<void>; done: Promise<void> };
/** `options` by name with what each means; none is a yes/no question. */
export type Question = { question?: string; options?: Record<string, string> };
/** As adapters get it: one question, answered as it is, or several, answered by their names. */
export type DecideInput = { content: string | Part[]; questions?: Record<string, Question> } & Question;
/** How likely each option is, the likeliest one, and how clear that is (1 all on one, 0 even). */
export type Decision = { choice: string; probabilities: Record<string, number>; confidence: number };

/** A plain string is short for one user message. */
export const text = (app: App, input: string | TextInput, opts?: Opts): Promise<TextOutput> =>
  request(app, "text", typeof input === "string" ? { messages: [{ role: "user", content: input }] } : input, opts);
/** A structured answer: JSON in the shape of `schema`. */
export const structured = <T>(app: App, input: StructuredInput<T>, opts?: Opts): Promise<T> => request(app, "structured", input, opts);
export const embed = (app: App, input: EmbedInput, opts?: Opts): Promise<number[][]> => request(app, "embed", input, opts);
/** Image URLs (data URLs where the provider returns bytes). */
export const image = (app: App, input: { prompt: string; size?: string; n?: number }, opts?: Opts): Promise<string[]> => request(app, "image", input, opts);
/** Speech to text. */
export const transcribe = (app: App, input: { file: File; language?: string }, opts?: Opts): Promise<Transcript> => request(app, "transcribe", input, opts);
/** Text to speech: the audio as a data URL. */
export const speak = (app: App, input: { text: string; voice?: string; format?: string }, opts?: Opts): Promise<string> => request(app, "speak", input, opts);
/** Music from a description: the audio's URL (a data URL where the provider returns bytes). */
export const music = (app: App, input: MusicInput, opts?: Opts): Promise<string> => request(app, "music", input, opts);
/** Talk live, by voice: see `LiveInput`. */
export const live = (app: App, input: LiveInput, opts?: Opts): Promise<LiveOutput> => request(app, "live", input, opts);
/** An image's text, as Markdown. */
export const ocr = (app: App, input: OcrInput, opts?: Opts): Promise<string> => request(app, "ocr", input, opts);
/** One text or many at once; the answer has the same shape. */
export const translate = <T extends string | string[]>(app: App, input: TranslateInput & { text: T }, opts?: Opts): Promise<T> => request(app, "translate", input, opts);
type Ask = { question?: string; options?: string[] | Record<string, string> };

const named = ({ question, options }: Ask): Question =>
  ({ question, options: Array.isArray(options) ? Object.fromEntries(options.map((o) => [o, o])) : options });

// a provider without probabilities: all on its choice
function decision({ choice, probabilities }: { choice: string; probabilities?: Record<string, number> }, { options }: Question): Decision {
  const names = Object.keys(options ?? { yes: "", no: "" });
  probabilities ??= Object.fromEntries(names.map((n) => [n, n === choice ? 1 : 0]));
  const entropy = -Object.values(probabilities).reduce((sum, p) => sum + (p > 0 ? p * Math.log(p) : 0), 0);
  return { choice, probabilities, confidence: names.length > 1 ? 1 - entropy / Math.log(names.length) : 1 };
}

/** Pick one of `options` (classify, route, judge), for text or images; `options` as names, or names
 *  with what each means. Without, a yes/no question: does it hold? Several `questions` about the same
 *  content go in one call, answered by their names. */
export function decide<K extends string>(app: App, input: { content: string | Part[]; questions: Record<K, Ask> }, opts?: Opts): Promise<Record<K, Decision>>;
export function decide(app: App, input: { content: string | Part[] } & Ask, opts?: Opts): Promise<Decision>;
export async function decide(app: App, { content, questions, ...single }: { content: string | Part[]; questions?: Record<string, Ask> } & Ask, opts?: Opts) {
  if (!questions) {
    const question = named(single);
    return decision(await request(app, "decide", { content, ...question }, opts), question);
  }
  const all = Object.entries(questions).map(([name, ask]) => [name, named(ask)] as const);
  if (!all.length) return {};
  const answers = await request(app, "decide", { content, questions: Object.fromEntries(all) }, opts);
  return Object.fromEntries(all.map(([name, question]) => [name, decision(answers[name], question)]));
}
