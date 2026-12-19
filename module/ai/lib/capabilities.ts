import { s, toJsonSchema } from "@qino/qino";

import { asked } from "./decide.ts";
import { AiError } from "./request.ts";

import type { StandardSchema } from "@qino/qino";
import type { DecideInput, Message, OcrInput, Part, StructuredInput, TranslateInput } from "../mod.ts";
import type { Capability } from "./request.ts";

type Schema = StructuredInput<unknown>["schema"];
const standard = (schema: Schema): schema is StandardSchema => "~standard" in schema;

/** A schema as JSON Schema: a Standard Schema converts, a JSON Schema is one already. */
export const jsonSchema = (schema: Schema): Record<string, unknown> => standard(schema) ? toJsonSchema(schema) : schema;

/** Parse a model's JSON answer (fences tolerated); a Standard Schema also validates it. */
export function parseStructured<T>(text: string, schema: StructuredInput<T>["schema"]): T {
  let value;
  try { value = JSON.parse(text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, "$1")); }
  catch { throw new AiError(`Not JSON: ${text.slice(0, 100)}`); }
  if (!standard(schema)) return value;
  const result = (schema as StandardSchema<T>)["~standard"].validate(value);
  if (result.issues) throw new AiError(`Invalid answer: ${result.issues.map((i) => i.message).join(", ")}`);
  return result.value;
}

const OCR = "Transcribe this document image to Markdown. Reproduce the content faithfully and completely, " +
  "including headings, lists and tables. Output only the Markdown content — no code fences, no commentary.";

const prompt = (system: string, content: string | Part[]): Message[] => [{ role: "system", content: system }, { role: "user", content }];

// Images need a vision model, tools one that calls them.
const needs = (input: { messages?: Message[]; content?: string | Part[]; tools?: unknown[] }) => [
  ...[input.content, ...input.messages?.map((m) => m.content) ?? []].some((c) => Array.isArray(c) && c.some((p) => p.type === "image")) ? ["vision"] : [],
  ...input.tools?.length ? ["tools"] : [],
];

export const aiCapabilities: Record<string, Capability> = {
  text: { needs },
  embed: { oneModel: true, needs: (input: { images?: string[] }) => input.images?.length ? ["vision"] : [] },
  structured: {
    needs,
    via: {
      text: async ({ schema, ...input }: StructuredInput<unknown>, next) => parseStructured((await next({
        ...input,
        messages: [{ role: "system", content: `Reply with JSON only, matching this JSON Schema: ${JSON.stringify(jsonSchema(schema))}` }, ...input.messages],
      })).text, schema),
    },
  },
  ocr: {
    via: {
      text: async ({ image }: OcrInput, next) => (await next({
        messages: [{ role: "user", content: [{ type: "image", url: image }, { type: "text", text: OCR }] }],
        temperature: 0,
        maxTokens: 16000,
      })).text.trim().replace(/^```(?:markdown)?\s*\n([\s\S]*)\n```$/, "$1"),
    },
  },
  translate: {
    via: {
      text: ({ text, to, from, format }: TranslateInput, next) => {
        const one = async (content: string) => (await next({
          messages: prompt(`Translate the user's text ${from ? `from "${from}" ` : ""}to "${to}".${format ? ` It is ${format === "md" ? "Markdown" : "HTML"}: keep the markup.` : ""} Reply with the translation only.`, content),
          temperature: 0,
        })).text;
        return Array.isArray(text) ? Promise.all(text.map(one)) : one(text);
      },
    },
  },
  decide: {
    needs,
    via: {
      structured: (input: DecideInput, next) => asked(input, async (questions) => {
        const all = Object.entries(questions).map(([name, { question, options = { yes: "yes", no: "no" } }]) => ({
          name, names: Object.keys(options),
          ask: `${question ?? "Classify the user's input."} Give each option's probability (0 to 1, summing to 1): ` +
            JSON.stringify(Object.entries(options).map(([option, meaning]) => meaning === option ? option : `${option}: ${meaning}`)),
        }));
        const shape = (names: string[]) => s.object(Object.fromEntries(names.map((n) => [n, s.number()])));
        const one = !input.questions; // a single question's answer is flat
        const raw = await next({
          messages: prompt(one ? all[0].ask : `Answer each question about the user's input, by its name:\n${all.map((q) => `${q.name}: ${q.ask}`).join("\n")}`, input.content),
          schema: one ? shape(all[0].names) : s.object(Object.fromEntries(all.map((q) => [q.name, shape(q.names)]))),
          temperature: 0,
        });
        return Object.fromEntries(all.map(({ name, names }) => {
          const answer = one ? raw : raw?.[name];
          const vals = names.map((n) => Math.max(0, Number(answer?.[n]) || 0));
          const sum = vals.reduce((a, b) => a + b, 0);
          if (!sum) throw new AiError("Invalid probabilities in the answer");
          const probabilities = Object.fromEntries(names.map((n, i) => [n, vals[i] / sum]));
          return [name, { choice: names[vals.indexOf(Math.max(...vals))], probabilities }];
        }));
      }),
    },
  },
};
