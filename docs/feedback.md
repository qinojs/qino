# qino Feedback

Gaps, bugs and friction found while using qino.

- Link where it was found; hit again → add the location (upvote), raise priority if needed
- Done → delete right away
- Keep it short, no history

- **Fresh install without `core.url` dies in `app.init()`**: a starter that sends mail during install (demo with `starter.shop`: order confirmations) reaches `messaging/lib/unsubscribe.ts:25` → `app.url()` throws "core.url is not set" and init aborts half-way; the site then answers 500. Hit with `demo/server.ts` on a new local DB without `QINO_URL` (the demo sets `core.url` only after init). The route hook fills it on the first request, but init comes first.
- **WXR import still drops parts of real WP sites** (`wp/wp.import/mod.ts`, hit with `projects/wp-compare`, WP 7.2 + popular plugins):
  - WooCommerce: a sale keeps only the sale price (the regular one is lost), attributes as such are not taken (only as variant names), units are assumed kg/cm (the WC options are not in a WXR).
  - `page_on_front` / `page_for_posts` are not in a WXR: the front page is only found when it replaces a same-titled page; the posts page is the site's blog, else the one page left empty (two empty pages: no guess).
  - Shortcodes other than `[contact-form-7]`, `[caption]`, `[embed]` stay raw text; Elementor: only heading, text, image, button, html, divider, video widgets.
  - Polylang: a translation fills the original's text blocks in order; forms, embeds and ACF blocks keep the original's language. WPML is not read.
  - Posts show no author.
- **`bun install` fails for a project depending on `file:…/qinojs/qino`**: `@std/assert@npm:@jsr/std__assert` → 404 from registry.npmjs.org (jsr packages need the jsr npm registry). Hit in `projects/wp-compare/qino`; worked around with a symlink in `node_modules/@qino/`.
- **"Posts & Pages" lists system pages** (Mein Konto, Profil, Sicherheit, Suche …) between the editor's own content. `wp/cms.backend.cms.wp_posts`.
- **Adding a language after setup leaves existing pages without URLs in it**: links fall back to `?cmspid=`. Hit in `projects/wp-compare` (starter in en, then `core.langs("de")`).
- **`cms.layout.standard.2` header on desktop**: navigation only behind a "Menu" button. A WP visitor expects a visible top nav (Astra default).
- **`Node.urlSet()` stores an address another page holds already**: two pages then answer to one URL, the older wins. `module/cms/lib/Node.ts` `urlSet`; hit by `wp.import` (now checks itself), `projects/wp-compare`.
- **A redirect knows no language**: `page_redirect.redirect` is a page id, `render` sends it to `node.url()` in the default language. An old link to a translation (`index.php/fr/a-propos/`) lands on the German page. `module/cms/lib/render.ts:14`, hit by `wp.import` in `projects/wp-compare`.
- **Product list looks unstyled next to a WooCommerce shop**: `cms.cont.shop.category` stacks its products, each with a large linked `h2`, the order table and the button; no image grid as WooCommerce users know it. `shop/cms.cont.shop.category`, `shop/cms.cont.shop.product`, seen in `projects/wp-compare` (`/de/shop`).
- **`u2.assets()` leaves elements undefined with u2 2.0**: since beta.10 an element or attribute file only exports its class, but `assets` links it as a plain script. A page without `u2/auto.js` shows the fallback text instead of the icon. `module/u2/mod.ts` `assets`; hit in `projects/life-saver.ch` (`cms.layout.cd`, pinned to 1.8.53 since). Idea: from 2.0 load them through u2's `useEl`/`useAttr`.
- **Stylesheet order depends on timing**: nested nodes add their css while rendering in parallel, so the first render after a start can link the same files in another order than later ones; with equal specificity another rule wins. `module/cms/lib/Node.ts` `html`, seen on two pages of z3280-murten.ch (Deno and Bun alike).
