# qino Feedback

Gaps, bugs and friction found while using qino.

- Link where it was found; hit again → add the location (upvote), raise priority if needed
- Done → delete right away
- Keep it short, no history

- **Fresh install without `core.url` dies in `app.init()`**: a starter that sends mail during install (demo with `starter.shop`: order confirmations) reaches `messaging/lib/unsubscribe.ts:25` → `app.url()` throws "core.url is not set" and init aborts half-way; the site then answers 500. Hit with `demo/server.ts` on a new local DB without `QINO_URL` (the demo sets `core.url` only after init). The route hook fills it on the first request, but init comes first.
- **WXR import still drops parts of real WP sites** (`wp/wp.import/mod.ts`, hit with `projects/wp-compare`, WP 7.2 + popular plugins):
  - WooCommerce: a sale keeps only the sale price (the regular one is lost), product categories and attributes as such are not taken, units are assumed kg/cm (the WC options are not in a WXR), old `/product/…` links do not redirect.
  - `page_on_front` / `page_for_posts` are not in a WXR: the front page is only found when it replaces a same-titled page, the posts page stays without a listing and posts land flat under the root.
  - Shortcodes other than `[contact-form-7]` stay raw text; Elementor: only heading, text, image, button, html, divider, video widgets.
  - Posts show no author.
- **`bun install` fails for a project depending on `file:…/qinojs/qino`**: `@std/assert@npm:@jsr/std__assert` → 404 from registry.npmjs.org (jsr packages need the jsr npm registry). Hit in `projects/wp-compare/qino`; worked around with a symlink in `node_modules/@qino/`.
- **"Posts & Pages" lists system pages** (Mein Konto, Profil, Sicherheit, Suche …) between the editor's own content. `wp/cms.backend.cms.wp_posts`.
- **Adding a language after setup leaves existing pages without URLs in it**: links fall back to `?cmspid=`. Hit in `projects/wp-compare` (starter in en, then `core.langs("de")`).
- **`cms.layout.standard.2` header on desktop**: navigation only behind a "Menu" button. A WP visitor expects a visible top nav (Astra default).
- **`Node.urlSet()` stores an address another page holds already**: two pages then answer to one URL, the older wins. `module/cms/lib/Node.ts` `urlSet`; hit by `wp.import` (now checks itself), `projects/wp-compare`.
- **Slugs translate "&" to English "and"** in every language: "Beiträge & Seiten" → `de/backend/cms/beitraege-and-seiten`. `urlize` in `module/core/lib/util.ts`, used by `module/cms/lib/urls.ts:18`, hit in `projects/wp-compare`.
