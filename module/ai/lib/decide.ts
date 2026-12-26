// deno-lint-ignore-file no-explicit-any
import { AiError } from "./request.ts";

import type { DecideInput, Question } from "../mod.ts";
import type { Adapter, Call } from "./request.ts";

const probability = (p: unknown): p is number => typeof p === "number" && Number.isFinite(p) && p >= 0 && p <= 1;

/** Runs `answer` for all questions of the input; a single one goes the same way, as `decide`. */
export const asked = async <T>({ question, options, questions }: DecideInput, answer: (questions: Record<string, Question>) => Promise<Record<string, T>>) =>
  questions ? answer(questions) : (await answer({ decide: { question, options } })).decide;

// with options a choice, without a noul (does it hold?): its probability of yes
const toProtocol = ({ question, options }: Question) => options
  ? { type: "choice", instructions: question ?? "Classify the input.", criteria: options }
  : { type: "noul", instructions: question ?? "Does it hold?", criteria: { true: "yes", false: "no" } };

function fromProtocol(answer: any = {}, { options }: Question) {
  if (!options) {
    if (!probability(answer.noul)) throw new AiError("Invalid probability in the answer");
    return { choice: answer.noul >= .5 ? "yes" : "no", probabilities: { yes: answer.noul, no: 1 - answer.noul } };
  }
  if (!Object.hasOwn(options, answer.choice)) throw new AiError(`Not an option: ${answer.choice}`);
  const probabilities = answer.probabilities;
  const names = Object.keys(options);
  if (!probabilities || Object.keys(probabilities).length !== names.length ||
    names.some((name) => !Object.hasOwn(probabilities, name) || !probability(probabilities[name]))) {
    throw new AiError("Invalid probabilities in the answer");
  }
  return { choice: answer.choice, probabilities };
}

export const each = <T, U>(map: Record<string, T>, fn: (value: T, name: string) => U): Record<string, U> =>
  Object.fromEntries(Object.entries(map).map(([name, value]) => [name, fn(value, name)]));

/** Decides natively: `send` posts the protocol's questions its service's way and returns the `answers`. */
export const natively = (input: DecideInput, send: (questions: Record<string, ReturnType<typeof toProtocol>>) => Promise<any>) =>
  asked(input, async (questions) => {
    const answers = await send(each(questions, toProtocol));
    return each(questions, (question, name) => fromProtocol(answers?.[name], question));
  });

const decide = (call: Call, input: DecideInput, path = "/systemone") => natively(input, async (questions) => {
  if (typeof input.content !== "string") throw new AiError("This decision adapter accepts text only");
  const res = await call.fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...call.key && { authorization: "Bearer " + call.key } },
    body: JSON.stringify({ model: call.model, state: input.content, questions }),
  });
  const data = await res.json();
  call.usage(data.usage?.input_tokens, data.usage?.output_tokens);
  return data.answers;
});

/** TypeSafe-compatible state, questions and answers, below the provider's versioned endpoint. */
export const systemone: Adapter = { decide: (call, input: DecideInput) => decide(call, input) };

/** The same decision protocol at `/decisions`. */
export const decisions: Adapter = { decide: (call, input: DecideInput) => decide(call, input, "/decisions") };
