# Issues & Beobachtungen (Gemini Audit)

Nur Punkte, die noch nicht in `docs/feedback/` (`issues.md`, `performance.md`, `security.md`, `a11y.md`, `ideas.md`) dokumentiert sind.

## Bugs & Modul-Grenzen

- **`module/seo` verletzt Modul-Grenzen und exportiert ungenutzte Symbole (bricht `module_boundaries.test.ts`):**
  - [seo/gsc.ts#L2](../module/seo/gsc.ts#L2) importiert statisch `{ grants, grantUrl, token }` aus `@qino/qino/auth.oauth.grant`, obwohl `seo/manifest.json` keine Abhängigkeit auf `auth.oauth.grant` deklariert (bei optionaler Nutzung dynamisch hinter `hasOAuthGrant(app)` importieren oder deklarieren).
  - [seo/mod.ts#L18-L42](../module/seo/mod.ts#L18-L42) exportiert 9 Symbole (`DetectedSnippet`, `GSC_SCOPE`, `ServiceDef`, `detectServiceSnippet`, `detectVerificationSnippet`, `fileContentType`, `isValidMetaName`, `parseLinks`, `serviceById`), die kein anderes Modul importiert.
- **`module/browser/mod.ts` klebt bei fehlgeschlagenem Proxy-Start:** [browser/mod.ts#L100](../module/browser/mod.ts#L100) speichert `run.proxy ??= proxy()` auf `run`, räumt `run.proxy` bei Rejection aber nicht wieder weg. Alle weiteren `open()`-Aufrufe auf derselben Browser-Instanz scheitern dadurch dauerhaft bis zum Disconnect.
- **`wp/wp.shop_extras` Low-Stock-Warnung ignoriert Varianten-Bestand:** [wp.shop_extras/plugin.ts#L57-L60](../wp/wp.shop_extras/plugin.ts#L57-L60) prüft bei `shop:ordered` nur `shop_product.stock`, obwohl `cms.shop.stock` bei Varianten den Bestand auf `shop_variant.stock` führt.

## Performance & Ressourcen

- **Unbegrenzte In-Memory-Caches ohne Eviction:**
  - [core/lib/DbTextManager.ts#L9](../module/core/lib/DbTextManager.ts#L9): `#cache = new Map<string, DbText>()` wächst unbegrenzt (im Gegensatz zu `DbTable.#rows` mit `WeakRef` oder `SessionManager.#cache` mit `MAX_CACHED`).
  - [auth.oauth/lib/provider.ts#L16](../module/auth.oauth/lib/provider.ts#L16): `discoveryCache` ohne Grössenlimit/TTL.
- **`module/mcp` baut alle API-Tool-Schemas bei jedem einzelnen Tool-Aufruf neu:** [mcp/mod.ts#L92](../module/mcp/mod.ts#L92) ruft pro `tools/call` `toTools(ctx.app.apiTree).find(...)` auf und traversiert damit den gesamten `apiTree` inkl. JSON-Schema-Aufbau nur für ein einzelnes Tool.

## Duplikate & Konsistenz

- **Doppelter DB-Clock-Drift Health-Check:** [core/healthChecks.ts#L195-L200](../module/core/healthChecks.ts#L195-L200) (`notice["db-time unlike os-time"]`, Schwelle 2 s) und [cms.backend.system/healthChecks.ts#L21-L26](../module/cms.backend.system/healthChecks.ts#L21-L26) (`warning["database clock differs"]`, Schwelle 60 s) duplizieren sowohl die Dialekt-SQL (`dbEpochSql` vs. `UNIX_NOW`) als auch den Check selbst.
- **Identische Helfer in Geschwistermodulen:**
  - `isWritable()` / `writablePage()` in [cms.video_editor/lib/service.ts#L10-L22](../module/cms.video_editor/lib/service.ts#L10-L22) und [cms.image_editor/lib/service.ts#L12-L24](../module/cms.image_editor/lib/service.ts#L12-L24).
  - `claim()` in [cms.backend.superuser.messaging.sms/render.ts#L131](../module/cms.backend.superuser.messaging.sms/render.ts#L131) und [cms.backend.superuser.messaging.email/render.ts#L288](../module/cms.backend.superuser.messaging.email/render.ts#L288).
  - `userName()` in [cms.backend.superuser.messaging.email/render.ts#L354](../module/cms.backend.superuser.messaging.email/render.ts#L354) und [cms.backend.superuser.messaging/plugin.ts#L495](../module/cms.backend.superuser.messaging/plugin.ts#L495).
  - `match()` in [score/mod.ts#L56](../module/score/mod.ts#L56) und [ai.embed/mod.ts#L30](../module/ai.embed/mod.ts#L30).
- **CSS `flex: 1` (Basis 0) entgegen `CODING-RULES.md`:** 17 Stellen in `pub/*.css`, u. a. [cms.layout.backend/pub/main.css#L82](../module/cms.layout.backend/pub/main.css#L82), [cms.frontend/pub/panel/panel.css#L112](../module/cms.frontend/pub/panel/panel.css#L112), [cms.backend.cms.tree.urls/pub/main.css#L8](../module/cms.backend.cms.tree.urls/pub/main.css#L8), [cms.cont.my.tasks/pub/main.css#L255](../task/cms.cont.my.tasks/pub/main.css#L255).
