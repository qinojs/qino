# Developing CMS modules

Access/permissions are documented in [ACCESS.md](ACCESS.md).

A CMS module renders a page node. It exports a `cms.node` contract from its `plugin.ts`:

```ts
export const cms = {
  node: {
    css: ["pub/main.css"],   // stylesheets, added to the page <head>
    js:  ["pub/main.js"],    // client scripts, added to the page <head>
    render,                  // (node, { ctx, vars }) => string  — the node HTML
    parts: { list },         // named sub-renderers, reloadable on their own
  },
};
```

## Render output must be a single root element

`render` (and any `part` that replaces a node) **must return exactly one root element.**
The CMS injects `qcms-id` / `qcms-mod` into the **first tag** of the (trimmed) output
(`Node.htmlPrepared`, regex `/^<([^\s>]+)…/`).

A leading `<style>` or several top-level elements break this: the `qcms-*` attributes land
on the wrong element, `initNode(...)` gets that element as `el`, and your listeners are
never bound.

```ts
// ✗ wrong — <style> steals the qcms-id, the real content becomes a sibling
return `<style>…</style><div class=u2-flex>…</div>`;

// ✓ right — one root; put <style>/scripts inside it
return `<div class=u2-flex><style>…</style>…</div>`;
```

## Parts and client wiring

Reloadable fragments go into `parts`, wrapped in `<div cms-part="name">…</div>`. In the
client, use the helpers from `pub/js/cms.js` instead of calling `api` directly:

```js
import { cms, initNode } from "@qino/m/cms/pub/js/cms.js";

initNode("backend.superuser.requests.log", (el) => {
  const nid = Number(cms.el.nid(el));
  // reload one part with vars → server runs cms.node.parts[name](node, { ctx, vars })
  cms.reloadPart(nid, "list", { filter });
  // re-render the whole node
  cms.reloadNode(nid, { do: "optimize" });
});
```

`initNode` runs once per node element (matched by `qcms-mod`, the module name without
`cms.`). The second argument is `{ signal }`, an `AbortSignal` that aborts when the node is
removed or replaced (e.g. by `cms.reloadNode`), so `document`/`window` listeners and timers
can clean up cleanly. On the server, `render` and parts run in a request context, so `getCtx()` and `app.t`
are available.

## What a node is (`cms.node.is`)

A node *is* a product, an event … when the table of that kind has a row with the node's id as its
primary key (`x-qg-parent: page`, so it is copied and deleted with the node). That row is the only
criterion: lists join it, backend pages edit it, whatever module shows the node.

A content module names the kinds of its nodes, and the row is made when a node gets the module —
created or switched, never while rendering:

```ts
export const cms = { node: { render, is: ["shop_product"] } };
```

A node keeps what it is when its module changes. Any other node becomes one by inserting the row.

## Node settings are public and unchecked

Whoever may read a node may read its settings, also through the API (`GET /api/cms/node/:node/settings`,
`shape`). On a public page that is everyone. This is by design: modules use them in the browser too.

So nothing goes into `node.settings` that a visitor must not see: no passwords, tokens or private
addresses. That a module never renders a value, or that the panel shows it to editors only, does not
hide it. What the whole site shares belongs into the app settings (`app.settings`), which only
superusers read through the API.

Whoever may edit the node writes any value: the schema describes, it does not check. A module treats its
settings like input and checks where a value takes effect: a module it creates (see [ACCESS.md](ACCESS.md)),
an address, CSS. If the settings open data or devices, `cms.node.access: 1` leaves them to superusers.

## A node's image

A node's main image is its file `image`, as its main text is `main`. An image for one use carries
that use's name (`share` for shared links), a language's own `<name> <lang>`.
`cms.image(node, { use, orFirst })` reads `use`, else `image`, else with `orFirst` the first image
attached. It never creates placeholders: the module that shows the image provides those to upload
into, in edit mode only.

## GET parameter naming

A parameter needs a prefix when other modules may read the same request — action hooks, the
core pipeline, layouts, and content modules sharing a page. Prefix = module name with `_`
instead of `.`, then the name in camelCase: `cms_editmode`, `cms_nodeFilesZip`,
`cms_noFrontend`, `cms_versions_space`. No registry needed, and `ctx.req.query.cms_editmode`
stays plain property access.

Short names (`id`, `search`, `tab`) are fine where nothing else can collide: a backend node that
owns its page, an own route, a handler for its own upload field, or a value that must match the
node id (`export_table=<node id>`).

Exceptions (do not extend):
- `cmspid`, `lang` — core-owned, well-known short names.

## Change tracking (`node_changed`)

Every content change writes a row into `node_changed`. `lib/nodeChanged.ts` listens to the db
events (`table:insert-after`, `table:update-after`, `table:delete-before`), so every write through the table API is recorded.

```
node_changed
  id       PK
  log_id   request log entry (index)
  node_id  the cont/page that changed (index)
  page_id  its containing page (== node_id for pages) (index)
  data     small JSON: { table, op, name?, lang?, cols? }
```

- **A log, not a mapping**: one row per change, no dedup — editing a text and adding a file in
  one request gives two rows. Readers aggregate (`EXISTS`, `GROUP BY node_id`, `MAX(log.time)`
  via `log`). `data` is for display/debugging only, never for queries (JSON access differs per
  dialect); add a real column if you need a filter.
- **Text and file rows are found via their links**: the node comes from
  `page_text`/`page.title_id`/`page_file`. A new translation is an `INSERT` on an already linked
  `text` row, so it is tracked too.
- **Deleted nodes stay traceable**: on page delete, `page_id` is read from the parent before the
  row is gone.
- **No request context** (cron/CLI/boot): no row, like the versions history.
- `log_id` becomes `NULL` when the log row is deleted (like `page`/`text`): the rows remain but
  lose who/when (`log` → `sess` → `usr`). Field values are in the `_vers_*` tables;
  `node_changed` only links node and log.

Used by the access guard in `cms.versions/serverInterface.ts` (`logDetails`)
and the superuser history page (`cms.backend.superuser.versions.cms`). Older logs
have no rows (the access guard then denies).
