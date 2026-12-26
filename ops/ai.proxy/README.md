# ai.proxy

Offers the AI of this app to other apps. The provider keys, the choice of models and the costs stay in one place;
the others have one key, and a budget.

| Module | |
| --- | --- |
| `ai.proxy` | the endpoint, and the client for it |
| [cms.backend.ai.proxy](../cms.backend.ai.proxy/) | clients, keys, budgets and what was used |

It speaks the format of OpenAI and OpenRouter below `<app>/ai.proxy/`, so it works with anything that takes such an
endpoint: `chat/completions` (tools, images, JSON Schema, streaming), `embeddings`, `images`, `audio/speech`,
`audio/transcriptions`, `systemone` for decisions, and DeepL's `translate` (form or JSON, `DeepL-Auth-Key` or `Bearer`). Behind it is [ai](../../module/ai/): every provider type and
its fallback from model to model work for the clients too. `model` goes first if it is one of ai's; any other name,
such as `qino`, leaves the choice to ai. Embeddings need a model by its name, since vectors of different models don't
mix. Live talks, music and batches are not offered.

## Another Qino app

```ts
import { connect } from "@qino/qino/ai.proxy";
await connect(app, { url: "https://ops.example.com/", key }); // providers, key and a model for everything
```

With `model` one of the proxy's models goes first, for whatever it can do; without it the proxy chooses.

After that `text(app, …)`, `decide(app, …)` and whatever builds on them work there as with any provider. Translations
go through a second provider of type `deepl` (`qino.translate`), so the proxy translates with what it has for that, a
translation service where there is one, not by prompt to a chat model.

A client whose server may reach nothing but the proxy can also read the web through it: `web({ url, key }, address)` gives
a page or picture (at most 5 MB, never from the proxy's own network). It costs nothing, but stops with the budget.

## Clients and users

A client is a server or a program. Its key is shown once and kept as a hash. A client that serves many makes a key for
each of its users without asking the proxy:

```ts
await userKey(key, "farm"); // <client>.farm.<signature>
```

Such a key can only call, and only on the budget of that user. `users(proxy)` lists what the users used this month, and
`users(proxy, { name, budget })` sets a budget; both take the client's key. Calls without a user count for the client
itself.

Budgets are USD a month (UTC): one for the client, all users together, and one per user, with a default. When one is
used up, calls get a 402 until the next month or a higher budget. Counted is what the models cost by the prices in ai;
calls of models without a price are counted apart. Calls already under way are not stopped, so a budget can be exceeded
a little.

Requests are answered before they get a session or a log entry: neither questions nor answers are stored.
