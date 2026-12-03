# Qino `wp` Store

46 standalone WordPress-parity modules for Qino — built without modifying any existing Qino code.

## Usage

```ts
import { App } from "@qino/qino";

const app = new App();
app.stores.add(import.meta.resolve("./module/store.json"));
const wp = app.stores.add(import.meta.resolve("./wp/store.json"));

// Full WordPress-parity CMS bundle:
wp.add("starter.wp");

// Optional shop add-ons (requires qino/shop + qino/fin):
// wp.add("wp.shop_extras");
// wp.add("cms.cont.wp.reviews");

await app.init();
```

## Module Groups

- **WordPress Feel & UI**: `wp.adminbar`, `wp.customizer`, `cms.backend.config.wp_customizer`, `wp.backend_ux`
- **Blogging & Community**: `cms.cont.wp.blog`, `wp.comments`, `cms.cont.wp.comments`, `cms.backend.cms.wp_comments`, `cms.cont.wp.author`, `cms.cont.wp.reactions`
- **Editorial & Content Modeling**: `wp.workflow`, `cms.backend.cms.wp_posts`, `wp.acf`, `cms.backend.cms.wp_acf`, `cms.cont.wp.acf`, `wp.taxonomy`, `cms.cont.wp.taxonomy`, `cms.backend.cms.wp_taxonomy`, `cms.backend.cms.wp_translations`
- **SEO & Redirects**: `wp.seo`, `cms.backend.cms.wp_seo_audit`, `wp.redirects`, `cms.backend.cms.wp_redirects`, `cms.cont.wp.breadcrumb`
- **Content Blocks**: `cms.cont.wp.oembed`, `cms.cont.wp.code`, `cms.cont.wp.callout`, `cms.cont.wp.share`, `cms.cont.wp.menu`, `cms.cont.wp.reusable`, `cms.cont.wp.darkmode`, `cms.cont.wp.register`
- **Access, Performance & Compliance**: `wp.password`, `wp.maintenance`, `wp.cache`, `wp.consent`
- **Media, Migration, Backup & Webhooks**: `wp.media`, `cms.backend.cms.wp_media`, `wp.import`, `cms.backend.cms.wp_import`, `cms.backend.system.wp_backup`, `wp.webhooks`, `cms.backend.system.wp_webhooks`
- **Shop Extras (optional)**: `wp.shop_extras`, `cms.cont.wp.reviews`
- **Starter Bundle**: `starter.wp`
