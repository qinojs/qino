# Qino

<p align="center">
  <img src="module/cms.layout.backend/pub/logo.svg" alt="Qino" width="140">
</p>

**Qino is a TypeScript framework for building web apps that people and AI agents can use together.**

Define an action once. Your web interface can call it over HTTP, and an AI agent can call it as a tool through the [Model Context Protocol (MCP)](module/mcp/USAGE.md). Both use the same implementation and permission checks.

For example, a sales team could use a stock lookup in two ways. A salesperson checks availability in a browser. An agent handling an order checks the same stock before drafting a reply. You can give the agent permission to look up stock while reserving order approval for the sales team.

Qino runs on **Bun, Node.js and Deno** and supports **SQLite, MariaDB and PostgreSQL**. A Qino app is a standard HTTP request handler that you can run on its own or embed in another application.

[Documentation](https://docs.qino.schwups.ch/en/docs/) · [See how to define an action](#declarative-by-design) · [Connect an AI client to the Qino CMS demo](https://demo.qino.schwups.ch/en/service/edit-with-ai?utm_source=github&utm_medium=framework_readme&utm_campaign=qino_demo_feedback)

## What you can build with Qino

- **Identity and access** — sessions, password and passkey login, WebAuthn step-up, social login via OAuth 2.0 / OpenID Connect, API keys and bearer tokens.
- **Users, groups, and permissions** — accounts, profiles, memberships and access rules.
- **Communication** — send, store and track email, web push, SMS and Telegram; add your own channels.
- **AI and agents** — configurable AI providers for chat, OCR and transcription; an MCP server exposes your application's actions.
- **Content and back office** — a modular CMS with inline editing, localization, layouts, media and custom content types.
- **Files and media** — store files and generate image variants through one API.
- **Self-hosted frontend assets** — approved CDN dependencies are proxied and cached locally.
- **Operations** — settings, scheduled jobs, request hooks and error reporting, all as modules.

Use only what you need. Modules work without configuration, declare their dependencies and can be replaced.

## Why Qino

- **Runs on Bun, Node and Deno** — Bun first; TypeScript, ESM, and Web APIs from end to end.
- **Modular** — features are ordinary modules, no framework magic.
- **Declarative APIs** — define an action tree once, serve it over HTTP, MCP or other adapters.
- **Database-ready** — one query API for SQLite, PostgreSQL and MySQL.
- **Secure** — bound SQL parameters, structured access control, modern authentication.
- **Multi-tenant** — several `App` instances share one runtime without sharing state.
- **Embeddable** — run Qino directly or mount it inside a Hono application.

## Quick start

Choose one runtime and start in an empty folder. Create the project file first so the installer won't use a parent project.

| Runtime | Create this file | Install | Start after saving `server.ts` |
|---|---|---|---|
| Bun | `package.json` with `{ "private": true, "type": "module" }` | `bun add qinojs` | `bun server.ts` |
| Node.js 26+ | Same `package.json` | `npm install qinojs` | `node --import qinojs/node server.ts` |
| Deno | `deno.json` with `{}` | `deno add jsr:@qino/qino@^0.8` | `deno run -A server.ts` |

Save this as `server.ts`. For Deno, replace `"qinojs"` with `"@qino/qino"` in the import.

```ts
import { Access, App, sys } from "qinojs";

const app = new App();

app.apiTree = {
  hello: {
    get: {
      access: Access.PUBLIC,
      execute: () => ({ message: "Hello from Qino" }),
    },
  },
};

await app.init();
sys.serve({ port: 8080, hostname: "127.0.0.1" }, app.fetch);
```

Run the start command above. Open <http://127.0.0.1:8080/api/hello> to see `{"message":"Hello from Qino"}`. Stop the server with Ctrl+C before starting another example on the same port.

Want an editable website instead? [Your first website](https://github.com/qinojs/cms/blob/main/docs/tutorial/README.md) takes you from an empty folder to a site with your own layout and content block.

## SQLite, PostgreSQL, or MySQL

SQLite is the default and needs no configuration. For PostgreSQL or MySQL, change the connection string:

```ts
const sqlite = new App({ db: "sqlite:/absolute/path/app.sqlite" });
const postgres = new App({ db: "postgresql://user:pass@localhost:5432/app" });
const mysql = new App({ db: "mysql://user:pass@localhost/app" });
```

Queries are tagged templates; interpolated values become bound parameters:

```ts
const user = await app.db.row`
  SELECT * FROM usr WHERE username = ${username}
`;
```

The query is rendered for the active database dialect.

## Declarative by design

The action tree keeps routing, validation, access control and execution in one place, and can be served over more than one interface.

```ts
import { Access, App, s } from "qinojs";

const app = new App();

app.apiTree = {
  products: {
    ":id": {
      paramSchema: s.number(),
      resolve: (id) => id,
      get: {
        description: "Look up available stock for a public product",
        access: Access.PUBLIC,
        execute: ({ id }) => app.db.row`
          SELECT id, name, available_stock FROM product WHERE id = ${id}
        `,
      },
    },
  },
};
```

With the MCP module enabled, the same action is available via `GET /api/products/:id` and as an MCP tool. This example assumes a `product` table with public stock levels. For internal data, restrict access to authorised users.

## Web-standard HTTP

`app.fetch` works wherever a standard request handler is accepted:

```ts
sys.serve({ port: 8080 }, app.fetch); // or Bun.serve, Deno.serve
```

Hono is optional. Use the adapter to mount Qino below an existing route:

```ts
import { Hono } from "hono";
import { App, sys } from "qinojs";
import { honoAdapter } from "qinojs/hono";

const app = new App();
await app.init();

const hono = new Hono();
hono.route("/app", honoAdapter(app));

sys.serve({ port: 8080 }, hono.fetch);
```

## CMS included

The CMS is built from ordinary modules: inline editing, layouts, content types, localization, files and images, user administration and a modular backend. The core stays small.

The CMS currently lives in this repository under [`module/cms`](module/cms/). The [Qino CMS repository](https://github.com/qinojs/cms) provides the product overview. To build a site, follow [Your first website](https://github.com/qinojs/cms/blob/main/docs/tutorial/README.md). Then [read a page over MCP](module/starter.cms/README.md#read-a-page-over-mcp). For the people who edit it: [Look after your website](https://github.com/qinojs/cms/blob/main/docs/editing/README.md), also [in German](https://github.com/qinojs/cms/blob/main/docs/editing/README.de.md).

[Qino CMS product information from schwups GmbH](https://schwups.ch/qino) is available in German.

Try the CMS with the [English walkthrough](https://demo.qino.schwups.ch/en/service/try-it?utm_source=github&utm_medium=framework_readme&utm_campaign=qino_demo_feedback) or the [German walkthrough](https://demo.qino.schwups.ch/de/service/ausprobieren?utm_source=github&utm_medium=framework_readme&utm_campaign=qino_demo_feedback). Create a page, edit it in place, then check which role can see it. Use sample data. The sandbox resets every night, and its built-in AI assistant is disabled.

[Share what happened in the Qino CMS feedback thread](https://github.com/qinojs/cms/issues/1).

## Documentation

[Build your first app](https://docs.qino.schwups.ch/en/docs/getting-started/), [define an API action](https://docs.qino.schwups.ch/en/docs/api-actions/) and [expose actions to an MCP client](https://docs.qino.schwups.ch/en/docs/mcp/).

The [core documentation](module/core/docs/) covers [modules](module/core/docs/module.md), [database access](module/core/docs/db.md) and [file transforms](module/core/docs/transform.md).

Module guides: [authentication](module/auth/README.md) — [passkeys](module/auth.webauthn/USAGE.md), [social login](module/auth.oauth/USAGE.md), [authenticator apps](module/auth.totp/README.md), [backup codes](module/auth.backup_codes/README.md) — [MCP](module/mcp/USAGE.md), [web push](module/messaging.webpush/README.md) and [Telegram](module/messaging.telegram/README.md).

## License

[MIT](LICENSE)

## Browse the source

[Qino source — read every line of Qino with comments, reading tours and Markdown](https://source.qino.schwups.ch/)
