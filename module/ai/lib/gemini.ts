// deno-lint-ignore-file no-explicit-any
import { AiError } from "./request.ts";
import { each, natively } from "./decide.ts";
import { openai } from "./openai.ts";

import type { DecideInput, MusicInput, Part } from "../mod.ts";
import type { Adapter, Call } from "./request.ts";

/** Post to one of Gemini's own APIs, beside the OpenAI-compatible endpoint. */
const post = async (call: Call, path: string, body: Record<string, unknown>) => (await call.fetch("/../" + path, {
  method: "POST",
  headers: { "x-goog-api-key": call.key, "content-type": "application/json" },
  body: JSON.stringify({ model: call.model.replace(/^models\//, ""), ...body }),
})).json();

function toContent(part: Part) {
  if (part.type === "text") return part;
  const [, mime_type, data] = part.url.match(/^data:([^;,]+);base64,(.*)$/s) ?? [];
  return { type: "image", ...data ? { data, mime_type } : { uri: part.url } };
}

/** Gemini: OpenAI-compatible (endpoint …/v1beta/openai), music (Lyria) through its own Interactions API,
 *  decisions (text and images) through its Decisions API. */
export const gemini: Adapter = {
  ...openai,
  decide: (call, input: DecideInput) => natively(input, async (questions) => {
    const data = await post(call, "decisions", {
      input: typeof input.content === "string" ? input.content : input.content.map(toContent),
      questions: each(questions, (q) => q.type === "noul" ? { ...q, criteria: undefined } : q), // it knows yes and no, and rejects `true`
    });
    call.usage(data.usage?.total_input_tokens, data.usage?.total_output_tokens);
    return data.answers;
  }),
  music: async (call, { prompt, lyrics, seconds }: MusicInput) => {
    // lyrics and length go in the prompt: Lyria has no fields for them
    const input = [prompt, seconds && `Length: about ${seconds} seconds.`, lyrics && `Lyrics:\n${lyrics}`].filter(Boolean).join("\n\n");
    const data = await post(call, "interactions", { input, response_format: { type: "audio" } });
    const audio = data.steps?.flatMap((s: any) => s.type === "model_output" ? s.content ?? [] : []).find((c: any) => c.type === "audio");
    if (!audio?.data) throw new AiError("No audio in the answer", 502);
    call.usage(input.length, 1);
    return `data:${audio.mime_type ?? "audio/mpeg"};base64,${audio.data}`;
  },
};
