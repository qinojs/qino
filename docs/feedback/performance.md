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
7. **Broad `html:has(...)` rules in `cms.layout.studio.1`**  
   [main.css#L22-L62](../../module/cms.layout.studio.1/pub/main.css#L22-L62) nests 20+ `&:has([data-…])` rules directly under `html:has(> body #container.studio)`, triggering document-wide `:has()` style invalidation on DOM mutations. Setting the attributes (or variables) directly on `#container.studio` or `html` avoids all of them.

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

- Unbegrenzte `Map`-Caches ohne Eviction: [locale.currency/lib/rates.ts#L72-L86](../../module/locale.currency/lib/rates.ts#L72-L86) (`days`), [cms.cont.map.openstreet/lib/geocode.ts#L35](../../module/cms.cont.map.openstreet/lib/geocode.ts#L35) (`misses`), [cms.templateParser/mod.ts#L11-L23](../../module/cms.templateParser/mod.ts#L11-L23) (Remote-Templates), [cms.image/imageData.ts#L10](../../module/cms.image/imageData.ts#L10) (`read`-Map), [auth.oauth/lib/provider.ts#L20](../../module/auth.oauth/lib/provider.ts#L20) (`discoveryCache`, auch ohne TTL), [dashboard.calendar/plugin.ts#L34,L115](../../extras/cms.cont.dashboard.calendar/plugin.ts#L34) (`fetched`).
- Dasselbe pro `App`: [DbTextManager.ts#L9](../../module/core/lib/DbTextManager.ts#L9), [DbFileManager.ts#L35](../../module/core/lib/DbFileManager.ts#L35) und [CMS.ts#L30-L32](../../module/cms/lib/CMS.ts#L30-L32) (`#nodes`, `#idsByUrl`) wachsen mit dem Inhalt der Site. Vorbilder: `DbTable.#rows` (`WeakRef`), `SessionManager.#cache` (`MAX_CACHED`).
- [ops/cms.backend.hosting.backup/host/helper.ts#L632-L648](../../ops/cms.backend.hosting.backup/host/helper.ts#L632-L648): unbegrenzter `restic`-NDJSON-Puffer.

### 317. Ungecachte Disk-I/O & `magick identify` im Request-Pfad

- [cms.image/imageData.ts#L101-L123](../../module/cms.image/imageData.ts#L101-L123): `vectorData()` liest und parst SVGs noch bei jedem `<cms-image>`-Render von Disk (Raster-Metadaten sind inzwischen in-memory gecacht); fehlgeschlagene Preview-Transforms ([imageData.ts#L58-L63](../../module/cms.image/imageData.ts#L58-L63)) werden ohne Negativ-Cache bei jedem Render neu gestartet. Lösungsidee: Breite/Höhe einmalig beim Upload/Ersetzen in `file` speichern.
- [FileTransformer.ts#L139-L190](../../module/core/lib/transform/FileTransformer.ts#L139-L190) & [gifGuard.ts#L13](../../module/core/lib/transform/transformers/gifGuard.ts#L13): tmpDir + `magick identify` auch bei unbearbeiteten `/dbFile/`-Requests; zudem startet `#toolchain()` ([FileTransformer.ts#L113-L118](../../module/core/lib/transform/FileTransformer.ts#L113-L118)) beim ersten Transform alle 11 externen Binaries (inkl. `inkscape`/`magick -list format`).
- [gallery.photoswipe1/plugin.ts#L31-L47](../../cms-legacy/cms.cont.gallery.photoswipe1/plugin.ts#L31-L47): ImageMagick pro Request.

### 341. Request-Pfad & N+1 in CMS/Core (`Node.html`, `dbfiles`, `dbtable`, `Intl`, DNS)

- [cms/lib/Node.ts#L191](../../module/cms/lib/Node.ts#L191): `await fs.isFile(mod.data + "pub/main.css")` pro gerendertem Node im Request-Pfad.
- [cms.backend.superuser.dbfiles/plugin.ts#L116-L118](../../module/cms.backend.superuser.dbfiles/plugin.ts#L116-L118): `await f.used()` einzeln für jede Datei, deren `COUNT(*)`-Subqueries alle 0 sind (bis 1000 Zeilen).
- [cms.cont.dbtable/lib/query.ts#L113](../../module/cms.cont.dbtable/lib/query.ts#L113) (`listTables()` pro Render).
- Für jede [Tabellenzelle](../../module/cms.cont.dbtable/plugin.ts#L117-L122) zerlegt [`select`](../../module/cms.cont.dbtable/lib/types.ts#L89-L93) dieselben Feldoptionen erneut. Die Optionen einmal je Feld und Renderdurchlauf aufbereiten. Bei doppelten Schlüsseln muss die Leseansicht weiterhin den ersten Treffer zeigen.
- [cms.cont.my.clients/plugin.ts#L71](../../module/cms.cont.my.clients/plugin.ts#L71) (blockierendes Reverse-DNS im HTML-Render).

### 171. CMS-Baum macht N+1-Queries

Alle Tree-Serialisierer laufen über `treeToJson()`, das Kinder, Titel und Access pro Node einzeln lädt ([api-exports.ts](../../module/cms/api-exports.ts#L38-L59), [Node.ts](../../module/cms/lib/Node.ts#L108)).

Vorschlag: Teilbäume ebenenweise laden, Titel/Access gebündelt holen oder die Caches vorfüllen.

### 352. Einzelner Tool-Aufruf baut alle API-Tool-Schemas

[mcp/mod.ts#L92](../../module/mcp/mod.ts#L92) ruft pro `tools/call` `toTools(ctx.app.apiTree).find(…)` auf und baut dafür die Tools samt JSON-Schemas des ganzen Baums. Dasselbe in [cms.backend.ai.agents/plugin.ts#L501](../../module/cms.backend.ai.agents/plugin.ts#L501) (`vars.run`).

### 322. N+1-Queries & blockierende Aufrufe in Modulen

- Die [KI-Proxy-Liste](../../ops/cms.backend.ai.proxy/plugin.ts#L39) lädt alle Clients und ruft je Client [drei weitere Abfragen](../../ops/ai.proxy/lib/clients.ts#L79) ab. Bei 100 Clients sind das 301 Abfragen.
- [SEO Insights](../../module/cms.backend.cms.seo.insights/insights.ts#L328) ermittelt die stärkste Quelle aller Einstiegsseiten, zeigt aber nur 15 an. Im Vergleich mit synthetischen Daten war die Auswahl vor der Quellensuche bei grossen Listen schneller, bei kleinen unter Bun teils langsamer.
- [event.category](../../module/cms.cont.event.category/plugin.ts#L34-L45) und das [Archiv von wp.taxonomy](../../wp/cms.cont.wp.taxonomy/plugin.ts#L106-L118) prüfen und laden ihre Einträge nacheinander statt parallel, auf öffentlichen Seiten.
- [userCard](../../module/cms.backend.superuser.messaging/plugin.ts#L354) lädt bei jedem Aufruf alle Benutzer in ein `<select>`, ebenso [contacts](../../module/cms.backend.superuser.messaging.email/render.ts#L237).
- Die [WordPress-Beitragsliste](../../wp/cms.backend.cms.wp_posts/plugin.ts#L196) prüft für jede geladene Seite `isPublic()`, zeigt aber nur 25.
- [tableStatus](../../module/cms.backend.superuser.db/lib/tableStatus.ts#L37) zählt unter SQLite jede Tabelle der Übersicht mit `COUNT(*)` und `dbstat`, bei grossen Datenbanken beides ein voller Durchlauf.
- [cms.text get()](../../module/cms.text/api.ts#L32) fragt je Sprache einzeln ab, eine Abfrage über `text_id` genügt.
- Backend-Seiten stellen beim Rendern dieselbe Abfrage mehrfach, weil Seite und Teil je für sich laden. Gemessen: [forms()](../../module/cms.backend.cms.form/render.ts#L16) und [capabilities()](../../module/cms.backend.ai/render.ts#L27) je dreimal, [accessGroups()](../../module/cms.backend.cms.tree.access/plugin.ts#L17) zweimal, dort dazu eine Abfrage pro Seite. Kleine Tabellen, darum wenig dringend.
- Der Shop fragt pro Produkt einer Liste [variants()](../../shop/cms.shop/lib/rows.ts#L93) einzeln ab ([cms.cont.shop.product](../../shop/cms.cont.shop.product/plugin.ts#L29)), auf öffentlichen Seiten.
- [rowLink](../../fin/cms.backend.fin/mod.ts#L181) und `refLink` suchen für jede Tabellenzeile die Zielseite neu ([toModuleUrl](../../module/cms.backend/lib/backend.ts#L107) → [nodeByModule](../../module/cms/lib/CMS.ts#L77), ungecacht). Gemessen: 25 Zeilen ergeben in `fin.bank` und `fin.subscription` 25 gleiche Abfragen. Den Link einmal vor der Schleife holen, wo das Ziel fix ist.

[cms.accessRules/plugin.ts#L42-L60](../../module/cms.accessRules/plugin.ts#L42-L60), [DbTextManager.ts#L58-L67](../../module/core/lib/DbTextManager.ts#L58-L67), [cms.shop.mail/plugin.ts#L62-L64](../../shop/cms.shop.mail/plugin.ts#L62-L64) (blockierender SMTP), [cms.shop.minimum/plugin.ts#L22-L28](../../shop/cms.shop.minimum/plugin.ts#L22-L28), [cms.shop.options/plugin.ts#L15-L20](../../shop/cms.shop.options/plugin.ts#L15-L20), [cms.cont.shop.cart/plugin.ts#L32-L43](../../shop/cms.cont.shop.cart/plugin.ts#L32-L43), [cms.cont.dbtable/lib/types.ts#L94-L108](../../module/cms.cont.dbtable/lib/types.ts#L94-L108), [ai.user_memory/plugin.ts#L63-L70](../../module/ai.user_memory/plugin.ts#L63-L70), [translate.export/plugin.ts#L47-L53](../../module/cms.backend.config.translate.export/plugin.ts#L47-L53), [fin.hosting/mod.ts#L103-L133](../../fin/fin.hosting/mod.ts#L103-L133) (N+1 Subscription-Scans bei `sync()`), [ai.embed/mod.ts#L54-L56](../../module/ai.embed/mod.ts#L54-L56) (redundante `candidates()`-Query), [wp.workflow/plugin.ts#L53-L59](../../wp/wp.workflow/plugin.ts#L53-L59) (N+1 auf `?wp_preview=`), Admin-Perf: [superuser.module/stores.ts#L159](../../module/cms.backend.superuser.module/stores.ts#L159), [cms.backend.ai/render.ts#L186-L254](../../module/cms.backend.ai/render.ts#L186-L254), [cms.backend.ai/lib/sources.ts#L258-L262](../../module/cms.backend.ai/lib/sources.ts#L258-L262), [ai/lib/batch.ts#L64](../../module/ai/lib/batch.ts#L64), [wp.backend_ux/plugin.ts#L154-L166](../../wp/wp.backend_ux/plugin.ts#L154-L166) (rekursiver N+1-Baum-Walk pro Tastenanschlag in Cmd+K-Suche), [cms.backend.shop.products/plugin.ts#L69-L74](../../shop/cms.backend.shop.products/plugin.ts#L69-L74) (lädt alle Produkte & Nodes für Kategorie-Dropdown), [fin/pub/money.js#L8](../../fin/fin/pub/money.js#L8) (`new Intl.NumberFormat` pro Zelle), [messaging.webpush/mod.ts#L69-L90](../../module/messaging.webpush/mod.ts#L69-L90) (unbegrenzte `Promise.all`-Parallelität), unbegrenzte Admin-Abfragen/Renders: [cms.backend.newsletter/render.ts#L380-L467](../../module/cms.backend.newsletter/render.ts#L380-L467), [superuser.dbfiles/plugin.ts#L41-L44](../../module/cms.backend.superuser.dbfiles/plugin.ts#L41-L44) (`fs.text` ohne Grössenlimit), [superuser.error_report/plugin.ts#L154-L171](../../module/cms.backend.superuser.error_report/plugin.ts#L154-L171) (`list()` ohne `LIMIT`).

### 278. Extrahierter Dateitext gehört nicht in die Zeile `file`

`file.text` hält den extrahierten Text einer Datei als Suchindex ([DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L325)). Jedes `SELECT f.*` (Dateiliste `LIMIT 1000`, Filebrowser `LIMIT 500`, CMS-Dateisuche) lädt den Volltext jeder Zeile mit, ohne ihn je zu rendern; deshalb deckelt `MAX_TEXT` bei 8'000 Zeichen.

Vorschlag: eigene Tabelle für den Text (Schlüssel `file_id` oder `md5` noch zu entscheiden), Fulltext-Index dort, Suche per Join. `file.*` wird wieder leicht und `hpos`/`vpos` bleiben unberührt.

### `db.one()` / `db.row()` ohne `LIMIT 1` auf nicht-eindeutigen Spalten

[Db.ts#L137-L147](../../module/core/lib/db/Db.ts#L137-L147) ruft `query()[0]` auf — ohne `LIMIT 1` holt die DB alle passenden Zeilen und verwirft den Rest. Betroffen u. a. [fin.subscription/mod.ts#L45,L159](../../fin/fin.subscription/mod.ts#L45), [fin.hosting/mod.ts#L117,L302,L306](../../fin/fin.hosting/mod.ts#L117), [fin.invoice/mod.ts#L275,L326](../../fin/fin.invoice/mod.ts#L275), [fin.payment/mod.ts#L105](../../fin/fin.payment/mod.ts#L105), [user.image/plugin.ts#L12](../../module/user.image/plugin.ts#L12), [sites/lib/limits.ts#L42](../../ops/sites/lib/limits.ts#L42), [cms.shop.invoice/plugin.ts#L9](../../shop/cms.shop.invoice/plugin.ts#L9).
