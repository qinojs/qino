# starter.cms

A website to start from. Applied once, then everything belongs to the site.

## Getting started

### On Bun or Node

[Your first website](https://github.com/qinojs/cms/blob/main/docs/tutorial/README.md) starts with this starter and goes on to a layout and
a content block of your own. Its [first step](https://github.com/qinojs/cms/blob/main/docs/tutorial/README.md#1-start-the-site) has the two
files and the commands for both runtimes.

### On Deno

In a new folder, create `deno.json` containing `{}` and save this as `server.ts`:

```ts
const qino = "https://jsr.io/@qino/qino/0.8.1/";

const { App } = await import(qino + "module/core/mod.ts");
const app = new App(); // files and the SQLite database next to this file
app.stores.add(qino + "module/store.json").add("starter.cms");
await app.init();

Deno.serve({ port: 8080, hostname: "127.0.0.1" }, app.fetch);
```

```sh
deno run -A server.ts
```

The first start downloads modules and browser files from [JSR](https://jsr.io/@qino/qino).
Allow several minutes. If the terminal reports `could not be fetched` and the editor is missing,
check your connection, restart the server to retry the downloads and reload the page.
Keep the same version for the code and the store. Deno's default 24-hour minimum dependency age
can exclude a newly published release.

Open <http://127.0.0.1:8080/login> and follow [Sign in and edit](https://github.com/qinojs/cms/blob/main/docs/tutorial/README.md#2-sign-in-and-edit).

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

## Read a page over MCP

In `server.ts`, replace the line that adds `starter.cms` before `await app.init()`.
On Deno, keep `qino + "module/store.json"` as the argument to `app.stores.add()`.

```ts
const store = app.stores.add(import.meta.resolve("./node_modules/qinojs/module/store.json"));
store.add("starter.cms");
store.add("auth.api_keys");
store.add("mcp");
store.add("cms.backend.superuser.security.auth.api_keys");
```

Restart the server. A fresh site has only the superuser `su`. For a client that only reads pages,
create a user under **Backend → Users** and give it only the access it needs.
In **Backend → Superuser → Security → Authentication → API Keys**, select the user,
enter a name and click **Create key**. Copy the key now. It is shown once and grants that user's permissions.

Connect a local [MCP client](../mcp/USAGE.md) to `http://127.0.0.1:8080/mcp` using
Streamable HTTP. Set the header `Authorization: Bearer <key>` in the client's private settings.
Try this request:

> Use `cms_tree_get` with `{"filter":"p"}` to find Home. Pass its numeric ID as `node` to
> `cms_node_html_get`. What does the first heading say?

It should match the heading you saved, even if the menu still says *Home*. Revoke the test key
on the **API Keys** page when done.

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
