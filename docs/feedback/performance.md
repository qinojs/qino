# Performance — Open Optimizations

Remaining server and frontend/browser performance improvements measured against `mini` (`starter.cms` + `cms.layout.standard.2`, Bun + SQLite WAL, Chrome Mobile 4G 1.6 Mbps / 75 ms RTT).

## Frontend / Browser

1. **Enable bfcache via `Cache-Control: no-cache` on public GETs (`!ctx.user`)**  
   [App.ts#L214](../../module/core/lib/App.ts#L214) currently sets `no-cache, no-store` on all HTML responses, which disables Chrome bfcache. Switching unauthenticated GET responses to `no-cache` enables `pageshow.persisted === true` (**0 ms** back/forward navigation).
2. **Do not load `cms/pub/js/cms.js` for anonymous visitors**  
   [standard.2](../../module/cms.layout.standard.2/plugin.ts#L32), [houdini](../../module/cms.layout.houdini/plugin.ts#L44), [claude1](../../module/cms.layout.claude1/plugin.ts#L32) and [system](../../module/cms.layout.system/plugin.ts#L12) add it unconditionally, even though `cms.frontend` already loads it in edit mode. Removing it saves **−16 KB, −5 requests, 0 ms JS** (and drops `<script type=importmap>` + `<script id=qino-data>` when no other scripts are present). Pages with interactive modules still need it: #298.
3. **Drop `u2/auto.js` in finished layouts**  
   Loaded by [standard.2](../../module/cms.layout.standard.2/plugin.ts#L28), [standard.1](../../module/cms.layout.standard.1/plugin.ts#L20), [deck.1](../../module/cms.layout.deck.1/plugin.ts#L20), [houdini](../../module/cms.layout.houdini/plugin.ts#L27), [claude1](../../module/cms.layout.claude1/plugin.ts#L23) and [system](../../module/cms.layout.system/plugin.ts#L11). Its cost, unbundled CSS and expensive CSS rules are tracked in [u2](../../../../u2/docs/feedback/performance.md).
4. **`backdrop-filter: blur` in layouts**  
   [standard.1](../../module/cms.layout.standard.1/pub/main.css), [deck.1](../../module/cms.layout.deck.1/pub/main.css), [claude1](../../module/cms.layout.claude1/pub/main.css): costly to composite, especially on mobile.
5. **HTTP compression (gzip / brotli)**  
   If not handled by a reverse proxy (e.g. Caddy), compressing HTML/CSS/JS reduces transfer size by **−52% to −65%**.
6. **Omit `qcms-id` / `qcms-mod` / `qcms-name` outside edit mode**  
   [Node.ts#L203-L213](../../module/cms/lib/Node.ts#L203-L213) — saves ~0.4–1.5 KB of HTML per page (verify no frontend CSS/JS selects on these attributes first).

## Server (Live Rendering)

1. **Only populate `csrfToken` in `App.ts` when scripts are present**  
   [App.ts#L204-L208](../../module/core/lib/App.ts#L204-L208) reads `ctx.csrfToken` unconditionally, triggering an extra `UPDATE sess` for new visitors even on script-free pages (e.g. `cms.layout.fast`).
2. **Parallelize `CMS.filter()` and `hreflang` URL generation**  
   - [CMS.ts#L159-L169](../../module/cms/lib/CMS.ts#L159-L169): sequential `for ... await` over child nodes (`isReadable()`, `access()`, `title()`).
   - [render.ts#L59-L60](../../module/cms/lib/render.ts#L59-L60): sequential `for (const l of langs) await speaker.url(l)` for `rel="alternate"` links.
3. **Lazy session & lazy client on anonymous cookieless GETs**  
   [SessionManager.ts#L135-L142](../../module/core/lib/SessionManager.ts#L135-L142), [init.ts#L24-L33](../../module/core/lib/ctx/init.ts#L24-L33) — currently runs 2 blocking DB `INSERT`s (`client` + `sess`) for every first-time visitor or bot. Deferring until write/auth cuts **−50% cold p95 / +39% cold req/s** (adds complexity in `core`).
4. **Access-log batching (with lazy `ctx.logId`)**  
   [init.ts#L57-L101](../../module/core/lib/ctx/init.ts#L57-L101) — each request runs a background `INSERT INTO log`, contending on the SQLite write lock. Batching yields **+38% warm throughput / −45% concurrent p95** on SQLite (higher complexity in `core`).

---

## Code-Review Performance Issues

| Issue | Wichtigkeit | Aufwand | Punkte | Zeilen Code |
| --- | ---: | ---: | ---: | ---: |
| 298. Browser-Seiten laden mehr JS als sie brauchen | **** | *** | 12 | ±0 |
| 306. 3 DB-Queries pro anonymem Request nach Session-Ablauf | **** | *** | 12 | +20 |
| 338. Prozessweite `Map`-Caches ohne Eviction & unbegrenzter NDJSON-Puffer | *** | ** | 12 | +50 |
| 317. Ungecachte Disk-I/O & `magick identify` im Request-Pfad | *** | *** | 9 | +40 |
| 341. Request-Pfad & N+1 in CMS/Core (`Node.html`, `dbfiles`, `dbtable`, `Intl`, DNS) | *** | *** | 9 | +50 |
| 171. CMS-Baum macht N+1-Queries | **** | **** | 8 | +140 |
| 351. Produktversand fragt Tarife einzeln pro Warenkorbposition ab | ** | ** | 8 | +10 |
| 352. Einzelner Tool-Aufruf baut alle API-Tool-Schemas | ** | ** | 8 | +10 |
| 278. Extrahierter Dateitext gehört nicht in die Zeile `file` | ** | *** | 6 | +40 |
| 322. N+1-Queries & blockierende Aufrufe in Modulen | *** | **** | 6 | +80 |

### 298. Browser-Seiten laden mehr JS als sie brauchen

Seit alle Bausteine `initNode` aus [cms.js](../../module/cms/pub/js/cms.js) importieren, lädt auch eine öffentliche Seite mit `cont.lang.choose` oder `cont.search` die ganze Datei samt `c1.js` und `SelectorObserver` (~13 KB unkomprimiert, drei Dateien) — gebraucht werden davon nur `initNode` und `cms.el`. Der Rest (Texte speichern, `bindSettings`, `reloadPart`) ist Editor-Zeug. Die Combobox lädt bereits erst beim ersten Fokus nach.

Vorschlag, als eigener Durchgang:
- `cms.js` auf einen schlanken Kern (`initNode`, `cms.el`, `reloadNode`) zurückschneiden; Editor-Teile lädt `cms.frontend` erst im Edit-Modus.
- Was erst durch eine Nutzeraktion gebraucht wird, per `import()` nachladen.
- Inventar pro Seitentyp (öffentlich, Login, Backend): was wird geladen, was davon tut etwas.

Nebenbedingung: möglichst keine zusätzlichen Dateien im Normalfall — jede ist eine Anfrage.

Ziel: so schnell laden, wie es technisch geht. Leitlinien:
- **Tiefe vor Anzahl:** Jede Ebene einer Import-Kette kostet einen Round-Trip (der Browser kennt `c1.js` erst nach dem Parsen von `cms.js`). Flach importieren; bekannte Abhängigkeiten per `<link rel=modulepreload>` sofort parallel anstossen — `ResHtml` kennt die Skripte und die Import-Map und könnte die Preloads selbst setzen.
- **Kritischer Pfad < ~14 KB komprimiert:** So viel passt ins erste TCP-Fenster (initcwnd 10 × ~1,4 KB) und kommt in einem Round-Trip an.
- **Bündeln, was immer zusammen gebraucht wird:** eine Datei à 10 KB schlägt fünf à 2 KB (Header-Overhead, schlechtere Kompression kleiner Dateien); Seltenes per `import()`.
- **Messen statt schätzen:** pro Seitentyp Anzahl Anfragen, Import-Tiefe und Bytes im kritischen Pfad festhalten, vorher und nachher.

### 306. 3 DB-Queries pro anonymem Request nach Session-Ablauf

[login.ts#L39-L45](../../module/core/lib/auth/login.ts#L39-L45), [L64-L69](../../module/core/lib/auth/login.ts#L64-L69): Bleibt `client.usr_id` bei `save_login = false` gesetzt, prüft jeder anonyme Folgerequest erneut gegen die DB. Gleiche Stelle wie „Remember-Me" in [issues.md](issues.md).

### 338. Prozessweite `Map`-Caches ohne Eviction & unbegrenzter NDJSON-Puffer

- Unbegrenzte `Map`-Caches ohne Eviction: [locale.currency/lib/rates.ts#L72-L86](../../module/locale.currency/lib/rates.ts#L72-L86) (`days`), [cms.cont.map.openstreet/lib/geocode.ts#L35](../../module/cms.cont.map.openstreet/lib/geocode.ts#L35) (`misses`), [cms.templateParser/mod.ts#L11-L23](../../module/cms.templateParser/mod.ts#L11-L23) (Remote-Templates), [cms.image/imageData.ts#L10](../../module/cms.image/imageData.ts#L10) (`read`-Map), [auth.oauth/lib/provider.ts#L20](../../module/auth.oauth/lib/provider.ts#L20) (`discoveryCache`, auch ohne TTL).
- Dasselbe pro `App`: [DbTextManager.ts#L9](../../module/core/lib/DbTextManager.ts#L9), [DbFileManager.ts#L35](../../module/core/lib/DbFileManager.ts#L35) und [CMS.ts#L30-L32](../../module/cms/lib/CMS.ts#L30-L32) (`#nodes`, `#idsByUrl`) wachsen mit dem Inhalt der Site. Vorbilder: `DbTable.#rows` (`WeakRef`), `SessionManager.#cache` (`MAX_CACHED`).
- [ops/cms.backend.hosting.backup/host/helper.ts#L632-L648](../../ops/cms.backend.hosting.backup/host/helper.ts#L632-L648): unbegrenzter `restic`-NDJSON-Puffer.

### 317. Ungecachte Disk-I/O & `magick identify` im Request-Pfad

- [cms.image/imageData.ts#L101-L123](../../module/cms.image/imageData.ts#L101-L123): `vectorData()` liest und parst SVGs noch bei jedem `<cms-image>`-Render von Disk (Raster-Metadaten sind inzwischen in-memory gecacht); fehlgeschlagene Preview-Transforms ([imageData.ts#L58-L63](../../module/cms.image/imageData.ts#L58-L63)) werden ohne Negativ-Cache bei jedem Render neu gestartet. Lösungsidee: Breite/Höhe einmalig beim Upload/Ersetzen in `file` speichern.
- [FileTransformer.ts#L139-L190](../../module/core/lib/transform/FileTransformer.ts#L139-L190) & [gifGuard.ts#L13](../../module/core/lib/transform/transformers/gifGuard.ts#L13): tmpDir + `magick identify` auch bei unbearbeiteten `/dbFile/`-Requests.
- [gallery.photoswipe1/plugin.ts#L31-L47](../../cms-legacy/cms.cont.gallery.photoswipe1/plugin.ts#L31-L47): ImageMagick pro Request.

### 341. Request-Pfad & N+1 in CMS/Core (`Node.html`, `dbfiles`, `dbtable`, `Intl`, DNS)

- [cms/lib/Node.ts#L191](../../module/cms/lib/Node.ts#L191): `await fs.isFile(mod.data + "pub/main.css")` pro gerendertem Node im Request-Pfad.
- [cms.backend.superuser.dbfiles/plugin.ts#L116-L118](../../module/cms.backend.superuser.dbfiles/plugin.ts#L116-L118): N+1 `await f.used()` über 1000 Zeilen trotz bereits berechneter `COUNT(*)`-Subqueries.
- [cms.cont.dbtable/lib/query.ts#L113](../../module/cms.cont.dbtable/lib/query.ts#L113) (`listTables()` pro Render); [cms.cont.dbrow/plugin.ts#L19](../../module/cms.cont.dbrow/plugin.ts#L19), [L35-L38](../../module/cms.cont.dbrow/plugin.ts#L35-L38) (doppeltes `Query.of(node)`).
- [cms.backend.fin/mod.ts#L14](../../fin/cms.backend.fin/mod.ts#L14), [locale.currency/mod.ts#L26-L39](../../module/locale.currency/mod.ts#L26-L39) & [cms.backend.calendar/pub/dashboard.js#L25-L27](../../module/cms.backend.calendar/pub/dashboard.js#L25-L27) (ungecachtes `new Intl.NumberFormat` / `Intl.DateTimeFormat` in Schleife); [cms.cont.my.clients/plugin.ts#L40-L45](../../module/cms.cont.my.clients/plugin.ts#L40-L45), [L71](../../module/cms.cont.my.clients/plugin.ts#L71) (neuer `Resolver` pro IP & blockierendes Reverse-DNS im HTML-Render).

### 171. CMS-Baum macht N+1-Queries

Alle Tree-Serialisierer laufen über `treeToJson()`, das Kinder, Titel und Access pro Node einzeln lädt ([api-exports.ts](../../module/cms/api-exports.ts#L38-L59), [Node.ts](../../module/cms/lib/Node.ts#L108)).

Vorschlag: Teilbäume ebenenweise laden, Titel/Access gebündelt holen oder die Caches vorfüllen.

### 351. Produktversand fragt Tarife einzeln pro Warenkorbposition ab

[shippingProvider.cost()](../../shop/cms.shop.shipping.product/plugin.ts#L25) wartet pro Position auf eine eigene Tarifabfrage, auch bei wiederholter Produkt-ID. Die relevanten Staffeln gesammelt laden und pro Position die höchste erreichte Mindestmenge wählen. Zwei Positionen desselben Produkts mit verschiedenen Mengen sowie Mengen unter der ersten Staffel testen.

### 352. Einzelner Tool-Aufruf baut alle API-Tool-Schemas

[mcp/mod.ts#L92](../../module/mcp/mod.ts#L92) ruft pro `tools/call` `toTools(ctx.app.apiTree).find(…)` auf und baut dafür die Tools samt JSON-Schemas des ganzen Baums. Dasselbe in [cms.backend.ai.agents/plugin.ts#L511](../../module/cms.backend.ai.agents/plugin.ts#L511) (`vars.run`).

### 322. N+1-Queries & blockierende Aufrufe in Modulen

- Die [KI-Proxy-Liste](../../ops/cms.backend.ai.proxy/plugin.ts#L39) lädt alle Clients und ruft je Client [drei weitere Abfragen](../../ops/ai.proxy/lib/clients.ts#L79) ab. Bei 100 Clients sind das 301 Abfragen.
- Die [SEO-Übersicht](../../module/cms.backend.cms.seo/render.ts#L133) liest Meta-Tags, Dateien und Dienste ein. Die eingebetteten Listen für [Meta-Tags](../../module/cms.backend.cms.seo/render.ts#L53), [Dateien](../../module/cms.backend.cms.seo/render.ts#L100) und [Dienste](../../module/cms.backend.cms.seo/render.ts#L78) bauen dieselben Maps beim vollständigen Rendern erneut auf.
- [SEO Insights](../../module/cms.backend.cms.seo.insights/insights.ts#L330) ermittelt die stärkste Quelle aller Einstiegsseiten, zeigt aber nur 15 an. Im Vergleich mit synthetischen Daten war die Auswahl vor der Quellensuche bei grossen Listen schneller, bei kleinen unter Bun teils langsamer.
- Das [SEO-Audit](../../module/cms.backend.cms.seo.audit/audit.ts#L110) erzeugt pro Sortiervergleich zwei temporäre Arrays, um die Fehler beider Seiten erneut zu zählen.

[cms.accessRules/plugin.ts#L42-L60](../../module/cms.accessRules/plugin.ts#L42-L60), [DbTextManager.ts#L58-L67](../../module/core/lib/DbTextManager.ts#L58-L67), [cms.shop.mail/plugin.ts#L62-L64](../../shop/cms.shop.mail/plugin.ts#L62-L64) (blockierender SMTP), [cms.shop.minimum/plugin.ts#L22-L28](../../shop/cms.shop.minimum/plugin.ts#L22-L28), [cms.shop.options/plugin.ts#L15-L20](../../shop/cms.shop.options/plugin.ts#L15-L20), [cms.cont.shop.cart/plugin.ts#L32-L43](../../shop/cms.cont.shop.cart/plugin.ts#L32-L43), [cms.cont.dbtable/lib/types.ts#L94-L108](../../module/cms.cont.dbtable/lib/types.ts#L94-L108), sequenzielle `await t` in ~12 `cms.cont.my.*`-Skripten ([cms.cont.my.totp/pub/main.js#L17-L33](../../module/cms.cont.my.totp/pub/main.js#L17-L33)), [ai.user_memory/plugin.ts#L63-L70](../../module/ai.user_memory/plugin.ts#L63-L70), [translate.export/plugin.ts#L47-L53](../../module/cms.backend.config.translate.export/plugin.ts#L47-L53), [fin.hosting/mod.ts#L103-L133](../../fin/fin.hosting/mod.ts#L103-L133) (N+1 Subscription-Scans bei `sync()`), [ai.embed/mod.ts#L55-L57](../../module/ai.embed/mod.ts#L55-L57) (redundante `candidates()`-Query), [wp.workflow/plugin.ts#L53-L59](../../wp/wp.workflow/plugin.ts#L53-L59) (N+1 auf `?wp_preview=`), [xlsx.ts#L12-L30](../../module/core/lib/sheet/xlsx.ts#L12-L30) (Allokationen), Admin-Perf: [superuser.module/stores.ts#L159](../../module/cms.backend.superuser.module/stores.ts#L159), [superuser.db.score/render.ts#L36-L41](../../module/cms.backend.superuser.db.score/render.ts#L36-L41), [cms.backend.ai/render.ts#L186-L254](../../module/cms.backend.ai/render.ts#L186-L254), [cms.backend.ai/lib/sources.ts#L258-L262](../../module/cms.backend.ai/lib/sources.ts#L258-L262), [ai/lib/batch.ts#L64](../../module/ai/lib/batch.ts#L64).

### 278. Extrahierter Dateitext gehört nicht in die Zeile `file`

`file.text` hält den extrahierten Text einer Datei als Suchindex ([DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L325)). Jedes `SELECT f.*` (Dateiliste `LIMIT 1000`, Filebrowser `LIMIT 500`, CMS-Dateisuche) lädt den Volltext jeder Zeile mit, ohne ihn je zu rendern; deshalb deckelt `MAX_TEXT` bei 8'000 Zeichen.

Vorschlag: eigene Tabelle für den Text (Schlüssel `file_id` oder `md5` noch zu entscheiden), Fulltext-Index dort, Suche per Join. `file.*` wird wieder leicht und `hpos`/`vpos` bleiben unberührt.

### Kleinigkeiten

- [ticket/mod.ts#L58-L65](../../module/ticket/mod.ts#L58-L65): `redeem()` berechnet den Hash des Handles zweimal (in `check()` und fürs `UPDATE`).
- [auth.oauth/lib/provider.ts#L13](../../module/auth.oauth/lib/provider.ts#L13): neuer `TextDecoder` pro `jwtPayload()`. Weitere `new TextDecoder()`/`new TextEncoder()` pro Aufruf: [ai.chatgpt/lib/account.ts#L120](../../module/ai.chatgpt/lib/account.ts#L120), [L136](../../module/ai.chatgpt/lib/account.ts#L136), [core/lib/fileStream.ts#L54](../../module/core/lib/fileStream.ts#L54), [ops/auth.oauth.relay/plugin.ts#L26](../../ops/auth.oauth.relay/plugin.ts#L26), [ops/sites/lib/socket.ts#L27](../../ops/sites/lib/socket.ts#L27), [ops/cms.backend.domain_monitor/lib/check.ts#L201](../../ops/cms.backend.domain_monitor/lib/check.ts#L201), [ops/cms.backend.hosting.backup/host/helper.ts#L507](../../ops/cms.backend.hosting.backup/host/helper.ts#L507).
- [ops/sites/lib/Pool.ts#L505](../../ops/sites/lib/Pool.ts#L505): das Wartungsintervall wird nie gestoppt und kann während `close()` noch einmal laufen.
