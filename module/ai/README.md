# ai

**Goal.** Built in logical layers:

- a complete AI harness
- simple, but brilliant
- automation
- self-improving

**One call per capability, whatever serves it.** The caller asks for a capability; ai picks the
model, falls back when it fails and reports each attempt.

```ts
import { decide, text, translate } from "@qino/qino/ai";

await translate(app, { text: "<p>Hallo</p>", from: "de", to: "en", format: "html" });
await decide(app, { content: mail, question: "Is this spam?" });
// { choice: "yes", probabilities: { yes: .9, no: .1 }, confidence: .53 }
await translate(app, { text: ["Titel", "Hallo"], to: "en" }); // many at once: ["Title", "Hello"]
const { text: answer, truncated, model } = await text(app, "Hi"); // model: who answered
```

`text`, `structured`, `embed`, `image`, `transcribe` (speech to text), `speak` (text to speech), `music`, `ocr` (image to Markdown), `translate`, `decide`, `live`: each is `request(app, capability, input)`.

**`live`** talks by voice. The browser's WebRTC offer (`sdp`) goes to the server, which hands it to
the provider with instructions and tools; the media then flow straight between browser and provider.
What is said and the tool calls come to the server (`onMessage`, `onToolCall`), so the browser runs
no tools and sees no instructions. The browser side is [`pub/live.js`](pub/live.js). The neutral
interface is ai's; each provider type speaks its own protocol in its adapter (OpenAI Realtime:
[`lib/openai.realtime.ts`](lib/openai.realtime.ts)). Give a realtime model (e.g. `gpt-realtime-2.1`
at an `openai` provider) the capability `live`. Its usage is not counted yet.

**`decide`** picks one of `options` — names, or `{ name: what it means }`; without options it is a yes/no
question (does it hold?). It answers `{ choice, probabilities, confidence }`: every option's probability,
the likeliest one, and how clear that is (1 − entropy / log n: 1 all on one, 0 even). Jev decides natively
(a noul without options); a provider without probabilities puts all on its choice.

Several questions about the same content go in one call, answered by their names:

```ts
const { nav, warm } = await decide(app, { content: "a quiet farm", questions: {
  nav: { question: "Where does the menu fit best?", options: ["top", "side"] },
  warm: { question: "Should the colours be warm?" },
} });
```

Native decisions use the same `state`, `questions`, `answers` protocol across compatible services.
The `systemone` adapter appends `/systemone` to `ai_provider.endpoint`; `decisions` appends
`/decisions`. Both serve `decide` on text and preserve the returned probabilities. Invalid or
incomplete probabilities fail the attempt and allow the usual fallback. The `gemini` adapter puts the
same questions and answers through Google's Decisions API, beside its chat endpoint, and takes images too.

| Service / route | Provider type | Endpoint (without the operation path) | Example `provider_model` |
| --- | --- | --- | --- |
| TypeSafe | `systemone` | `https://api.typesafe.ai/v1` | `jev-latest` |
| Liquid AI | `systemone` | `https://api.liquid.ai/decisions/v1` | `d1:free` |
| OpenRouter System One | `openrouter` | `https://openrouter.ai/api/v1` | `typesafe/jev-1.13` |
| OpenRouter Decisions | `decisions` | `https://openrouter.ai/api/alpha` | `typesafe/jev-1.13` |
| NanoGPT System One | `systemone` | `https://nano-gpt.com/api/v1` | `jev-latest` |
| NanoGPT Decisions | `decisions` | `https://nano-gpt.com/api/v1` | `typesafe/jev-latest` |
| Google Gemini | `gemini` | `https://generativelanguage.googleapis.com/v1beta/openai` | `models/gemini-decision-2` |

Endpoints and model names are configured data, not inferred from hostnames. Register the model's
`decide` capability, link it to the provider, and store its key under `core.keys[provider.name]`.
`provider_model` is the provider's model ID; only `gemini` strips a leading `models/` prefix for its Decisions and Interactions APIs. The `openrouter` adapter
keeps its existing chat, image and System One operations; `systemone` and `decisions` serve only
native decisions.

Protocol references: [TypeSafe HTTP API](https://docs.typesafe.ai/api),
[Liquid decision models](https://docs.liquid.ai/lfm/models/decision-models),
[OpenRouter System One](https://openrouter.ai/docs/guides/community/typesafe-sdk),
[OpenRouter Decisions](https://openrouter.ai/docs/api/api-reference/alphadecisions/submit-a-decisions-request),
[NanoGPT Jev](https://nano-gpt.com/models/text/typesafe/jev-latest),
[Gemini Decisions](https://aistudio.google.com/api-reference/decisions/create-decision.md).
Perplexity's reported `/v1/decisions` route can use
`decisions` with endpoint `https://api.perplexity.ai/v1` only if it implements the same protocol;
its hosted HTTP contract has not been verified here. SDK/binding gateways (Vercel, Cloudflare,
Netlify) and differently shaped LiteLLM routes need their own adapter integration.
Tests mock HTTP responses; no provider has been called with live credentials for this change.

**`music`** goes through [fal.ai](https://fal.ai) (type `fal`, endpoint `https://queue.fal.run`): one
queue for many models, each with its own input fields. Its public OpenAPI tells them, so `prompt`,
`lyrics` and `seconds` go into the fields the model has; a required one left empty fails before the call. Gemini (type `gemini`) makes it with Lyria through its
Interactions API, `lyrics` and `seconds` in the prompt.

## Models, providers, capabilities

- `ai_model`: the model as a unit (`llama-3.3-70b`), its `context_length` (a longer request skips it), `enabled` (what its offers are by default).
- `ai_model_capability`: what the model can do.
- `ai_model_score`: how good it is: `intelligence`, `coding`, `math` … (higher is better).
- `ai_provider`: endpoint, `type` (the adapter), `enabled` (what its offers are by default). Its key is `core.keys[name]`.
- `ai_model_provider`: where the model runs: its name there (`provider_model`), `cost_input`, `cost_output`, `speed`,
  `enabled`: calls go by this alone.

[cms.backend.ai](../cms.backend.ai/) fills them: providers from a catalog of known ones, their
models via `/models` (new ones on where their provider and model are), context, prices and capabilities from models.dev, every
Artificial Analysis benchmark as a score (key `core.keys["artificialanalysis.ai"]`), daily by cron.

The candidates (model at a provider) go by the weights in `prefer`: `cost`
(cheaper is better), `speed`, `quality` and any score. `quality` is the score named like the
capability (`image`, `speak`: its own benchmark) where there is one, else `intelligence`. Each is scaled between the candidates' worst (0) and
best (1): cost and speed by ratio and without the outer tenth on each side (a few free or very
dear offers would squeeze the others together), scores as they are; unknown counts as worst. Only the ratio of
the weights matters. Without `prefer`: `{ quality: 2, cost: 1, speed: 1 }`.

```ts
await text(app, "Write a parser", { prefer: { coding: 9, cost: 5, speed: 1 } });
await candidates(app, "text", input, opts); // who would answer, in order — without calling
```

Capabilities are free words: the ones above plus features a request may need, `vision` (images
in the messages) and `tools`. A model is a candidate if it has the capability and every need.

## Fallback

1. Candidates by `prefer`. A pinned model provider (`opts.modelProvider`) goes first, then a pinned
   model (`opts.model`); both still fall back.
2. A provider whose adapter can't serve the capability natively serves it through the capability's
   `via`: give a chat model `translate` and it translates by prompt.
3. At the end, the `via` capabilities themselves: no translation service means `translate` via `text`.

Embeddings never fall back to another model: its vectors wouldn't fit the index. Pin the model you
index with (`opts.model`): the pin binds, its offers count even when switched off.
Use `purpose: "index"` for stored content and `purpose: "query"` for search text. NVIDIA's
asymmetric embedding endpoint receives these as `input_type: "passage"` and `"query"`; Jina Omni
receives `task: "retrieval.passage"` and `"retrieval.query"`. A missing purpose defaults to indexing.
Set the provider type to `nvidia` or `jina` for those endpoints; both reuse the common OpenAI
operations. `embed(app, { images: [dataUrl] }, { model })` works with Jina Omni. The plain `openai`
adapter accepts text embeddings only.

A model at a provider that times out, is overloaded or fails with 5xx is skipped for a minute.
The timeout (`timeout_ms`) counts silence, not length: a long answer that keeps streaming is fine.
Once streamed text went out (`onText`), or the caller cancelled (`opts.signal`), nothing falls
back any more.

`cache: true` in the input keeps the prompt in the provider's cache where it caches only when asked
(OpenRouter for Anthropic): a cache hit costs a tenth, a write a quarter more. Off by default, as a
single call gains nothing; `run()` of ai.tools sets it, its steps send the same start again. OpenAI,
Gemini and others cache on their own.

## Batches

For work nobody waits for: many calls at once, answered within a day at about half the price.

```ts
await batch(app, "embed", { owner: "my.module", items: [{ id: "7", input: { texts: ["…"] } }, …] });
app.on("ai:batched", ({ owner, id, output, error }) => { if (owner === "my.module") … });
```

The best model whose provider has a batch API takes them (OpenAI's for OpenAI-compatible ones,
OpenRouter's: `text`, `structured`, `embed`); without one they are kept (`ai_batch_item`) and run
four at a time in the background. Either way each answer comes as `ai:batched`, polled every 5
minutes, after a restart too; after a crash one may come twice. A structured answer is shaped by its
schema, not validated.

## Browser

[ai.api](../ai.api/) offers the capabilities to signed-in users; [`pub/live.js`](pub/live.js) is the
browser side of `live`.

## Watching

Every attempt fires `ai:call` with `{ capability, id, model, provider, ms, input, output, error?, batch? }`
(`id` is the `ai_model_provider`). [ai.stats](../ai.stats/) measures usage, errors and the
speed ai chooses by.

## Extending

Modules declare `aiAdapters` (provider types), `aiCapabilities` (needs and fallbacks per
capability) and `aiBatches` (batch APIs by provider type) in their plugin, as ai does for its own.
