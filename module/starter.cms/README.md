# starter.cms

A website to start from. Applied once, then everything belongs to the site.

## Getting started

### On Bun

In an empty folder, install Qino from npm:

```sh
bun add qinojs
```

Create `server.ts`:

```ts
import { App, sys } from "qinojs";

const app = new App({ dir: import.meta.resolve("./") });
app.stores.add(import.meta.resolve("./node_modules/qinojs/module/store.json")).add("starter.cms");
await app.init();

sys.serve({ port: 8080, hostname: "127.0.0.1" }, app.fetch);
```

Run `bun server.ts`, then open <http://localhost:8080/login>. Sign in as `su` with
the password printed on first start (also saved in `data/starter.cms/superuser.txt`).
Switch on editing in the top-right corner and open **First steps** in the menu.

### On Node

With Node.js 26, use `npm install qinojs` and the same `server.ts` as on Bun:

```sh
node --import qinojs/node server.ts
```

Open <http://localhost:8080/login> and follow the same first-run steps.

### On Deno

Create `server.ts` with Qino 0.7.10 or a newer version from [JSR](https://jsr.io/@qino/qino):

```ts
const qino = "https://jsr.io/@qino/qino/0.7.10/";

const { App } = await import(qino + "module/core/mod.ts");
const app = new App(); // files and the SQLite database next to this file
app.stores.add(qino + "module/store.json").add("starter.cms");
await app.init();

Deno.serve({ port: 8080, hostname: "127.0.0.1" }, app.fetch);
```

```sh
deno run -A server.ts
```

The version is named once: the code and the modules must come from the same release, otherwise
both are loaded twice. The first start downloads everything and takes a minute. With Deno’s
default 24-hour minimum dependency age, a just-published version may not resolve yet.

Other starters build on this one: add `starter.account` or `starter.ai` the same way.
`starter.shop` and `starter.fin` use the `shop/store.json` and `fin/store.json` files
in the package or checkout. The shop also needs the fin store.

<details>
<summary>Develop Qino from a Git checkout</summary>

Use a Git checkout only if you want to work on Qino itself. In an empty folder:

```sh
git clone https://github.com/qinojs/qino.git qino
cp qino/.npmrc .   # a workspace reads only the root's
```

`package.json` — item.js is released together with qino, so it may be younger than the minimum
release age; `bunfig.toml` exempts it:

```json
{ "private": true, "type": "module", "workspaces": ["qino"], "dependencies": { "@qino/qino": "workspace:*" } }
```

```toml
[install]
minimumReleaseAge = 86400
minimumReleaseAgeExcludes = ["@nuxodin/item", "@nuxodin/dump", "@nuxodin/reporter"]
```

`server.ts`:

```ts
import { App, sys } from "@qino/qino";

const app = new App({ dir: import.meta.resolve("./") }); // files and the SQLite database next to this file
app.stores.add(import.meta.resolve("./qino/module/store.json")).add("starter.cms");
await app.init();

sys.serve({ port: 8080, hostname: "127.0.0.1" }, app.fetch);
```

```sh
bun install --production
bun server.ts
```

</details>

## What it sets up

| | |
|---|---|
| Layout | `cms.layout.standard.2` on the root, unless the site already chose a layout |
| Pages | Home, Contact (form with name, email and message); Service with Search, Imprint, Privacy policy |
| Editors | First steps |
| System | Layout (holds the layout pages), Login with "forgot password", No access, Not found, Trash |
| Footer | lists the pages below Service |
| People | the group `admin`, allowed to edit every page, and the superuser `su` |
| Modules | contents, forms, images, file browser, versions, SEO, error reports, local copies of CDN assets (uncdn) and the backend |

Titles and texts come in English, German, French and Italian. Imprint and privacy policy
([cms.cont.imprint](../cms.cont.imprint/), [cms.cont.privacy](../cms.cont.privacy/)) take name and
address from the identity. Service stays out of the menu; pages added below it appear in
the footer.

## Starters

A starter is an ordinary module: its `dependencies` are what it brings, its `install()` builds the
content. Other starters build on this one: `starter.account`, `starter.ai`, `starter.shop`,
`starter.fin`. Each adds what it needs to *First steps*.

- **Applied once.** `install()` runs once per app, like any module's.
- **Handed over.** The starter installs its modules as modules of their own, so they stay when the
  starter is removed from `server.ts`, and each can be uninstalled alone.
- **Fills gaps.** Every page carries a name (`home`, `contact`, …) and is only created when no page
  has it. So *repair* on the module page brings back a deleted page and changes nothing else, and a
  starter added to an existing site leaves its pages alone.

[mod.ts](mod.ts) holds what starters share: `adopt()`, `page()`, `section()`, `prose()`, `todo()`.
