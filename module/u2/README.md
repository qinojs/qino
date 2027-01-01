# u2

Integrates the [u2](https://github.com/u2ui/u2) frontend framework into Qino pages: release pinning,
asset loading, site-identity variables, element helpers (`el`), and standalone system pages.

## Releases (`@u2/` vs `@qino/u2/`)

Two releases can coexist on a page via the import map:

- `@qino/u2/` — Qino's own pinned release (from `deno.json`), used by the backend, panel and editor.
- `@u2/` — the site's release. A layout sets it with `pin(ctx, "1.6.0")`; otherwise it defaults to
  Qino's release. Content modules reference `@u2/...` so they follow the layout.

## API (`@qino/qino/u2`)

- `root(version?)` — CDN root URL for a release (or Qino's default).
- `pin(ctx, version)` — maps `@u2/` to a specific release and adds it to the CSP.
- `assets(ctx, files)` — links `.css` and `.js` paths below `@u2/`.
- `identity(ctx)` — inlines the site's `identity` brand as u2 CSS variables (`--color`, `--accent`,
  `--color-bg`, `--font-1`) and preloads the uploaded brand font (including variable-font weight/width
  ranges read once in the background). Cached per app for **5 min** for guests and **3 s** for
  signed-in users (off in dev mode).
- `page(ctx, title, body, { status }?)` — renders a standalone, layout-free system page (e.g.
  sign-in, unsubscribe) with `noindex, nofollow`, `Referrer-Policy: no-referrer` and
  `X-Frame-Options: SAMEORIGIN`, then ends the route via `Output`.
- `el.*` — HTML helpers for u2 elements (e.g. `el.time()`).
