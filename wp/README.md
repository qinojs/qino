# Qino `wp` Store

46 standalone WordPress-parity modules for Qino — built cleanly on Qino's native CMS, `u2`, `seo`, `identity`, and `dbFiles` primitives without modifying any core Qino file.

## Usage

```ts
import { App } from "@qino/qino";

const app = new App();
app.stores.add(import.meta.resolve("./module/store.json"));
const wp = app.stores.add(import.meta.resolve("./wp/store.json"));

// Full WordPress-parity CMS bundle:
wp.add("starter.wp");

// Optional WordPress-familiar frontend layout (not auto-enabled by starter.wp):
// wp.add("cms.layout.wp.1");

// Optional shop add-ons (requires qino/shop + qino/fin):
// wp.add("wp.shop_extras");
// wp.add("cms.cont.wp.reviews");

await app.init();
```

## Moving a site with just the export and the old address

In **WordPress Import / Export**, choose **Root (Home)**, **Replace existing home page & menu** and **Use WordPress layout**. Supply the public home page URL. Enable media downloads to bring over the logo if it is an exported attachment. Only the supplied home page and selected media are fetched. A shared sidebar with existing contents is left intact.

The home page shows site defaults. Explicit page settings in the export take precedence. For Astra pages advertising a narrow width, posts default to narrow without a sidebar. Unregistered content is only considered for individual published entries linked in both the exported menu and the public navigation. Field definitions, live lists and custom plugin behaviour cannot be recovered from those links.

The backend and WXR API pause before hiding a previously imported product because a variation was disabled. Review `warnings` before resubmitting with the returned `confirmProductLocks`. For direct `importWxr` calls pass `confirmProductLocks: ""` on the first request. Supplying `siteUrl` also enables this check. Unattended calls without either option still enforce access restrictions immediately.

## Architecture Highlights

- **Native Qino & `u2` Primitives**: Uses `<u2-breadcrumb>`, `<u2-cookiebanner>`, `<u2-code>`, `<u2-alert>`, `el.time()`, `u2-behavior=share`, `u2.page()`, `jsonLd()`, `cms_image()`, `<input type=qgcms-page>`, and Qino's `identity` schema (`name`, `organization`, `contact`, `brand`).
- **Native Synced Reusable Blocks**: `cms.cont.wp.reusable` stores synced blocks as real Qino CMS nodes under `system/reusable/<slug>` (zero extra tables; full WYSIWYG, i18n & `cms.versions` support).
- **Accessible Modal Dialogs**: Backend quick editors (Posts Quick Edit + Password, SEO Live SERP Editor, Media Upload & Details, Comment Reply, Taxonomy Edit) use native `<dialog closedby="any">` modals with declarative `commandfor`/`command` triggers and Qino's backend design tokens.
- **WordPress WXR Migration**: `wp.import` imports posts, pages (preserving `<wp:post_parent>` hierarchy), `<wp:post_password>` protection, sticky flags, categories/tags, threaded comments, the site title, the menu (navigation order), Elementor layouts, Contact Form 7 forms, WooCommerce products (into the shop, if there is one), and optional `<wp:attachment_url>` media downloads with `_thumbnail_id` featured image linking. Pages a plugin fills (Shop, Cart …) map to the site's page of that title. Published WordPress links redirect to the imported pages and products. Polylang translations become the languages of one page (for the site's languages); `[caption]` and YouTube/Vimeo embeds are converted, other embeds become links; Yoast/Rank Math titles, descriptions and noindex are taken (not their templates); the posts page is the site's blog, else the one empty page. Re-imports tighten protection via `wp_import_map` and report unmappable protected forms, reusable blocks, or variations from older import maps by title instead of leaving them silently open.
- **SEO & Structured Data**: Emits canonical links, OpenGraph/Twitter tags, `x-default` hreflang, `Organization`, `WebSite` (`SearchAction`), `Person`, `BreadcrumbList`, `Product`/`AggregateRating`, and automatic `BlogPosting` JSON-LD on blog posts.
- **Bilingual (`en` + `de`)**: Includes `locale/de.json` translations for all WP backend screens and frontend blocks.
- **Multi-Tenant Safe & Fast**: Per-app `WeakMap<App, ...>` hot-path caches (0 extra DB queries on normal requests), batch SQL queries, shared pagination on large admin tables, non-blocking comment email notifications.

## Module Groups

- **WordPress Feel & UI**: `wp.adminbar`, `wp.customizer`, `cms.backend.config.wp_customizer`, `cms.layout.wp.1` (optional frontend layout, selectable per site/page), `wp.backend_ux` (`/wp-admin` and `/wp-login.php` lead to the backend)
- **Blogging & Community**: `cms.cont.wp.blog`, `wp.comments`, `cms.cont.wp.comments`, `cms.backend.cms.wp_comments`, `cms.cont.wp.author`, `cms.cont.wp.reactions`
- **Editorial & Content Modeling**: `wp.workflow`, `cms.backend.cms.wp_posts`, `wp.acf`, `cms.backend.cms.wp_acf`, `cms.cont.wp.acf`, `wp.taxonomy`, `cms.cont.wp.taxonomy`, `cms.backend.cms.wp_taxonomy`, `cms.backend.cms.wp_translations`
- **SEO & Redirects**: `wp.seo`, `cms.backend.cms.wp_seo_audit`, `wp.redirects`, `cms.backend.cms.wp_redirects`, `cms.cont.wp.breadcrumb`
- **Content Blocks**: `cms.cont.video.embed` (from the standard store), `cms.cont.wp.code`, `cms.cont.wp.callout`, `cms.cont.wp.share`, `cms.cont.wp.menu`, `cms.cont.wp.reusable`, `cms.cont.wp.darkmode`, `cms.cont.wp.register` (needs a mail sender: the account is created by the link it mails)
- **Access, Performance & Compliance**: `wp.password`, `wp.maintenance`, `wp.consent`
- **Media, Migration, Backup & Webhooks**: `wp.media`, `cms.backend.cms.wp_media`, `wp.import`, `cms.backend.cms.wp_import`, `cms.backend.system.wp_backup`, `wp.webhooks`, `cms.backend.system.wp_webhooks`
- **Shop Extras (optional)**: `wp.shop_extras`, `cms.cont.wp.reviews`
- **Starter Bundle**: `starter.wp`

## Tests

```sh
cd qino
deno check wp/*/plugin.ts wp/*/mod.ts wp/tests/wp.test.ts
bun test --timeout 60000 wp/tests/wp.test.ts
```
