# Performance — Open Optimizations

Remaining server and frontend/browser performance improvements measured against `mini` (`starter.cms` + `cms.layout.standard.2`, Bun + SQLite WAL, Chrome Mobile 4G 1.6 Mbps / 75 ms RTT).

## Frontend / Browser

1. **Enable bfcache via `Cache-Control: no-cache` on public GETs (`!ctx.user`)**  
   [App.ts#L214](../../module/core/lib/App.ts#L214) currently sets `no-cache, no-store` on all HTML responses, which disables Chrome bfcache. Switching unauthenticated GET responses to `no-cache` enables `pageshow.persisted === true` (**0 ms** back/forward navigation).
2. **`cms/pub/js/cms.js` still reaches most anonymous visitors**  
   Only [system](../../module/cms.layout.system/plugin.ts#L12) still adds it as a layout, but scripts import it for `initNode`: [houdini](../../module/cms.layout.houdini/pub/main.js#L1), [studio.1](../../module/cms.layout.studio.1/pub/main.js#L1) and [lang.choose](../../module/cms.cont.lang.choose/pub/main.js#L2), which is in the starter. Measured on `claude1` without such a script: 1 instead of 6 own JS files, 2.3 instead of 16 KB. The rest is #298.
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
8. **`syncTxt()` scans the entire DOM (`querySelectorAll('*')`) on every keystroke**  
   [cms.js#L81-L89](../../module/cms/pub/js/cms.js#L81-L89) calls `queryAllDeep()` on every `input` event in a `[cmstxt]` field, traversing every element in `document` (and recursively in shadow roots) just to find open shadow roots. Limiting the shadow-root lookup to `qino-cms` (or caching shadow hosts) avoids the full-DOM walk per keystroke.

## Server (Live Rendering)

1. **Only populate `csrfToken` in `App.ts` when scripts are present**  
   [App.ts#L204-L208](../../module/core/lib/App.ts#L204-L208) reads `ctx.csrfToken` unconditionally, triggering an extra `UPDATE sess` for new visitors even on script-free pages (e.g. `cms.layout.fast`).
2. **Lazy session & lazy client on anonymous cookieless GETs**  
   [SessionManager.ts#L135-L142](../../module/core/lib/SessionManager.ts#L135-L142), [init.ts#L24-L33](../../module/core/lib/ctx/init.ts#L24-L33) — currently runs 2 blocking DB `INSERT`s (`client` + `sess`) for every first-time visitor or bot. Deferring until write/auth cuts **−50% cold p95 / +39% cold req/s** (adds complexity in `core`).
3. **Access-log batching (with lazy `ctx.logId`)**  
   [init.ts#L57-L101](../../module/core/lib/ctx/init.ts#L57-L101) — each request runs a background `INSERT INTO log`, contending on the SQLite write lock. Batching yields **+38% warm throughput / −45% concurrent p95** on SQLite (higher complexity in `core`).

---

## Code-Review Performance Issues

| Issue | Wichtigkeit | Aufwand | Punkte | Zeilen Code |
| --- | ---: | ---: | ---: | ---: |
| 298. Browser-Seiten laden mehr JS als sie brauchen | **** | *** | 12 | ±0 |
| 338. Prozessweite `Map`-Caches ohne Eviction | *** | ** | 12 | +50 |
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

### 338. Prozessweite `Map`-Caches ohne Eviction

- Unbegrenzte `Map`-Caches ohne Eviction: [locale.currency/lib/rates.ts#L72-L86](../../module/locale.currency/lib/rates.ts#L72-L86) (`days`), [cms.cont.map.openstreet/lib/geocode.ts#L35](../../module/cms.cont.map.openstreet/lib/geocode.ts#L35) (`misses`), [cms.templateParser/mod.ts#L11-L23](../../module/cms.templateParser/mod.ts#L11-L23) (Remote-Templates), [cms.image/imageData.ts#L10](../../module/cms.image/imageData.ts#L10) (`read`-Map), [auth.oauth/lib/provider.ts#L20](../../module/auth.oauth/lib/provider.ts#L20) (`discoveryCache`, auch ohne TTL), [dashboard.calendar/plugin.ts#L34,L115](../../extras/cms.cont.dashboard.calendar/plugin.ts#L34) (`fetched`).
- Dasselbe pro `App`: [DbTextManager.ts#L9](../../module/core/lib/DbTextManager.ts#L9), [DbFileManager.ts#L35](../../module/core/lib/DbFileManager.ts#L35) und [CMS.ts#L30-L32](../../module/cms/lib/CMS.ts#L30-L32) (`#nodes`, `#idsByUrl`) wachsen mit dem Inhalt der Site. `DbFileManager.file(id)` und `CMS.node(id)` behalten auch IDs, die es nicht gibt: Anfragen mit beliebigen Nummern (`/dbFile/<id>/`, `?cmspid=<id>`) lassen den Speicher wachsen. Vorbilder: `DbTable.#rows` (`WeakRef`), `SessionManager.#cache` (`MAX_CACHED`).

### 317. Ungecachte Disk-I/O & `magick identify` im Request-Pfad

- [cms.image/imageData.ts#L101-L123](../../module/cms.image/imageData.ts#L101-L123): `vectorData()` liest und parst SVGs noch bei jedem `<cms-image>`-Render von Disk (Raster-Metadaten sind inzwischen in-memory gecacht); fehlgeschlagene Preview-Transforms ([imageData.ts#L58-L63](../../module/cms.image/imageData.ts#L58-L63)) werden ohne Negativ-Cache bei jedem Render neu gestartet. Lösungsidee: Breite/Höhe einmalig beim Upload/Ersetzen in `file` speichern.
- [FileTransformer.ts#L139-L190](../../module/core/lib/transform/FileTransformer.ts#L139-L190) & [gifGuard.ts#L13](../../module/core/lib/transform/transformers/gifGuard.ts#L13): tmpDir + `magick identify` auch bei unbearbeiteten `/dbFile/`-Requests; zudem startet `#toolchain()` ([FileTransformer.ts#L113-L118](../../module/core/lib/transform/FileTransformer.ts#L113-L118)) beim ersten Transform alle 11 externen Binaries (inkl. `inkscape`/`magick -list format`).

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

[mcp/mod.ts#L92](../../module/mcp/mod.ts#L92) ruft pro `tools/call` `toTools(ctx.app.apiTree).find(…)` auf und baut dafür die Tools samt JSON-Schemas des ganzen Baums. Dasselbe in [cms.backend.ai.agents/plugin.ts#L501](../../module/cms.backend.ai.agents/plugin.ts#L501) (`vars.run`). Gemessen: 2,2 ms für 397 Tools.

### 322. N+1-Queries & blockierende Aufrufe in Modulen

- Die [KI-Proxy-Liste](../../ops/cms.backend.ai.proxy/plugin.ts#L39) lädt alle Clients und ruft je Client [drei weitere Abfragen](../../ops/ai.proxy/lib/clients.ts#L79) ab. Bei 100 Clients sind das 301 Abfragen.
- [userCard](../../module/cms.backend.superuser.messaging/plugin.ts#L354) lädt bei jedem Aufruf alle Benutzer in ein `<select>`, ebenso [contacts](../../module/cms.backend.superuser.messaging.email/render.ts#L237).
- Die [WordPress-Beitragsliste](../../wp/cms.backend.cms.wp_posts/plugin.ts#L192) prüft für jede geladene Seite `isPublic()`, zeigt aber nur 25.
- [tableStatus](../../module/cms.backend.superuser.db/lib/tableStatus.ts#L37) zählt unter SQLite jede Tabelle der Übersicht mit `COUNT(*)` und `dbstat`, bei grossen Datenbanken beides ein voller Durchlauf.
- Backend-Seiten stellen beim Rendern dieselbe Abfrage mehrfach, weil Seite und Teil je für sich laden. Gemessen: [capabilities()](../../module/cms.backend.ai/render.ts#L27) und [plans()](../../fin/fin.subscription/mod.ts#L12) je dreimal, [sources()](../../fin/fin.hosting/mod.ts#L201) auf der Domain-Seite dreimal, [accessGroups()](../../module/cms.backend.cms.tree.access/plugin.ts#L17) zweimal, dort dazu eine Abfrage pro Seite. Kleine Tabellen, darum wenig dringend.
- Die [Datenpunkt-Seite](../../iot/cms.backend.iot/datapoints.ts#L172) lädt alle Messwerte der letzten 24 Stunden und zeigt 20. Bei mehr als 100 000 fehlt die Tabelle ohne Meldung.
- Der Shop fragt pro Produkt einer Liste [variants()](../../shop/cms.shop/lib/rows.ts#L93) einzeln ab ([cms.cont.shop.product](../../shop/cms.cont.shop.product/plugin.ts#L29)), auf öffentlichen Seiten.
- [rowLink](../../fin/cms.backend.fin/mod.ts#L181) und `refLink` suchen für jede Tabellenzeile die Zielseite neu ([toModuleUrl](../../module/cms.backend/lib/backend.ts#L107) → [nodeByModule](../../module/cms/lib/CMS.ts#L77), ungecacht). Gemessen: 25 Zeilen ergeben in `fin.bank` und `fin.subscription` 25 gleiche Abfragen. Den Link einmal vor der Schleife holen, wo das Ziel fix ist.

[cms.accessRules/plugin.ts#L42-L60](../../module/cms.accessRules/plugin.ts#L42-L60), [DbTextManager.ts#L58-L67](../../module/core/lib/DbTextManager.ts#L58-L67), [cms.shop.mail/plugin.ts#L62-L64](../../shop/cms.shop.mail/plugin.ts#L62-L64) (blockierender SMTP), [cms.shop.minimum/plugin.ts#L22-L28](../../shop/cms.shop.minimum/plugin.ts#L22-L28), [cms.shop.options/plugin.ts#L15-L20](../../shop/cms.shop.options/plugin.ts#L15-L20), [cms.cont.shop.cart/plugin.ts#L32-L43](../../shop/cms.cont.shop.cart/plugin.ts#L32-L43), [cms.cont.dbtable/lib/types.ts#L94-L108](../../module/cms.cont.dbtable/lib/types.ts#L94-L108), [ai.user_memory/plugin.ts#L63-L70](../../module/ai.user_memory/plugin.ts#L63-L70), [translate.export/plugin.ts#L47-L53](../../module/cms.backend.config.translate.export/plugin.ts#L47-L53), [fin.hosting/mod.ts#L103-L133](../../fin/fin.hosting/mod.ts#L103-L133) (N+1 Subscription-Scans bei `sync()`), [ai.embed/mod.ts#L54-L56](../../module/ai.embed/mod.ts#L54-L56) (redundante `candidates()`-Query), [wp.workflow/plugin.ts#L53-L59](../../wp/wp.workflow/plugin.ts#L53-L59) (N+1 auf `?wp_preview=`), Admin-Perf: [superuser.module/stores.ts#L159](../../module/cms.backend.superuser.module/stores.ts#L159), [cms.backend.ai/render.ts#L186-L254](../../module/cms.backend.ai/render.ts#L186-L254), [cms.backend.ai/lib/sources.ts#L259-L263](../../module/cms.backend.ai/lib/sources.ts#L259-L263), [ai/lib/batch.ts#L64](../../module/ai/lib/batch.ts#L64), [wp.backend_ux/plugin.ts#L154-L166](../../wp/wp.backend_ux/plugin.ts#L154-L166) (rekursiver N+1-Baum-Walk pro Tastenanschlag in Cmd+K-Suche), [cms.backend.shop.products/plugin.ts#L69-L74](../../shop/cms.backend.shop.products/plugin.ts#L69-L74) (lädt alle Produkte & Nodes für Kategorie-Dropdown), [fin/pub/money.js#L8](../../fin/fin/pub/money.js#L8) (`new Intl.NumberFormat` pro Zelle), [messaging.webpush/mod.ts#L69-L90](../../module/messaging.webpush/mod.ts#L69-L90) (unbegrenzte `Promise.all`-Parallelität), unbegrenzte Admin-Abfragen/Renders: [cms.backend.newsletter/render.ts#L380-L467](../../module/cms.backend.newsletter/render.ts#L380-L467), [superuser.dbfiles/plugin.ts#L41-L44](../../module/cms.backend.superuser.dbfiles/plugin.ts#L41-L44) (`fs.text` ohne Grössenlimit), [superuser.error_report/plugin.ts#L154-L171](../../module/cms.backend.superuser.error_report/plugin.ts#L154-L171) (`list()` ohne `LIMIT`).

### 278. Extrahierter Dateitext gehört nicht in die Zeile `file`

`file.text` hält den extrahierten Text einer Datei als Suchindex ([DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L325)). Jedes `SELECT f.*` (Dateiliste `LIMIT 1000`, Filebrowser `LIMIT 500`, CMS-Dateisuche) lädt den Volltext jeder Zeile mit, ohne ihn je zu rendern; deshalb deckelt `MAX_TEXT` bei 8'000 Zeichen.

Vorschlag: eigene Tabelle für den Text (Schlüssel `file_id` oder `md5` noch zu entscheiden), Fulltext-Index dort, Suche per Join. `file.*` wird wieder leicht und `hpos`/`vpos` bleiben unberührt.

### `db.one()` / `db.row()` ohne `LIMIT 1` auf nicht-eindeutigen Spalten

[Db.ts#L137-L147](../../module/core/lib/db/Db.ts#L137-L147) ruft `query()[0]` auf — ohne `LIMIT 1` holt die DB alle passenden Zeilen und verwirft den Rest. Betroffen u. a. [fin.subscription/mod.ts#L45,L159](../../fin/fin.subscription/mod.ts#L45), [fin.hosting/mod.ts#L117,L302,L306](../../fin/fin.hosting/mod.ts#L117), [fin.invoice/mod.ts#L275,L326](../../fin/fin.invoice/mod.ts#L275), [fin.payment/mod.ts#L105](../../fin/fin.payment/mod.ts#L105), [user.image/plugin.ts#L12](../../module/user.image/plugin.ts#L12), [sites/lib/limits.ts#L42](../../ops/sites/lib/limits.ts#L42), [cms.shop.invoice/plugin.ts#L9](../../shop/cms.shop.invoice/plugin.ts#L9).

### Weitere Request-Pfad- & Backend-Funde

- **`seo`: `readSeoMap()` liest Settings ungecacht im Request-Pfad**: [seo/plugin.ts#L162-L171,L234-L235,L363-L389](../../module/seo/plugin.ts#L162-L171) ruft `branch.read()` bei jedem HTML-Render (`meta`, `services`) und bei jedem Request mit Punkt im `appPath` (`files`) auf.
- **Ungecachte `fs.isFile()`-Aufrufe im Request-Pfad**: [cms.cont.html/codeFiles.ts#L25-L26](../../module/cms.cont.html/codeFiles.ts#L25-L26), [cms.cont.ts/codeFiles.ts#L25-L26](../../module/cms.cont.ts/codeFiles.ts#L25-L26), [cms.cont.ts/plugin.ts#L34](../../module/cms.cont.ts/plugin.ts#L34), [cms.layout.custom.9/plugin.ts#L32](../../module/cms.layout.custom.9/plugin.ts#L32).
- **`svgDecode.ratio()` liest die ganze SVG-Datei in den Speicher**: [svgDecode.ts#L16](../../module/core/lib/transform/transformers/svgDecode.ts#L16) ruft `fs.text(path)` nur für `.slice(0, 4000)` auf; die ersten 4 KB per `fs.stream(path, { start: 0, end: 4095 })` reichen.
- **`c1/scrollSync.mjs`: Leak & globaler Scroll-Listener bei Import**: [scrollSync.mjs#L49,L69](../../module/core/pub/js/c1/scrollSync.mjs#L49) hängt Fenster ohne Deduplizierung/Cleanup an `c1ScrollSyncTargetWindows` und führt `getSelector()` bei jedem Scroll-Event aus.
- **Sequenzielle / unnötige Arbeit in Backends & `my.tasks`**: [cms.backend.cms.module/plugin.ts#L216-L229](../../module/cms.backend.cms.module/plugin.ts#L216-L229) (bis zu 500 sequenzielle Awaits), [cms.backend.fin.subscription/render.ts#L158](../../fin/cms.backend.fin.subscription/render.ts#L158) (lädt alle Abos für eine Detailansicht), [cms.backend.fin.invoice/render.ts#L127](../../fin/cms.backend.fin.invoice/render.ts#L127) (`partyName(row)`/`JSON.parse` zweimal pro Zeile), [cms.cont.my.tasks/plugin.ts#L80-L83,L93-L95](../../task/cms.cont.my.tasks/plugin.ts#L80-L83) (16 sequenzielle `await t`), [ops/cms.backend.sites/plugin.ts#L20](../../ops/cms.backend.sites/plugin.ts#L20) (async `route`-Listener alloziert bei jedem Request ein Promise), [wp_seo_audit/plugin.ts#L60-L72](../../wp/cms.backend.cms.wp_seo_audit/plugin.ts#L60-L72) & [wp_translations/plugin.ts#L46-L54](../../wp/cms.backend.cms.wp_translations/plugin.ts#L46-L54) (Metadaten-Scan über 500 Seiten vor Paginierung auf 25).
- **`cms.filebrowser`: bis zu 500 sequenzielle N+1-Abfragen**: [plugin.ts#L84-L99](../../module/cms.filebrowser/plugin.ts#L84-L99).
- **`cms.backend.cms.seo.insights`: Dashboard-Widget fährt 6-Query-Report bei jedem Dashboard-Aufruf**: [plugin.ts#L21-L28](../../module/cms.backend.cms.seo.insights/plugin.ts#L21-L28).
- **`cms.layout.studio.1`: 32× `chosen(node)` pro Render**: [plugin.ts#L33-L43](../../module/cms.layout.studio.1/plugin.ts#L33-L43).
- **`cms.layout.houdini`: `paint()` liest 11× Style & Canvas ohne `willReadFrequently` pro Input-Event**: [widget.js#L92-L119](../../module/cms.layout.houdini/pub/widget.js#L92-L119).
- **`ai`: DB-Lookup auch bei 0 Vektor-Treffern / vor Score-Filter**: [ai.agent/lib/search.ts#L27-L28,L62](../../module/ai.agent/lib/search.ts#L27-L28), [ai.web/mod.ts#L124-L125](../../module/ai.web/mod.ts#L124-L125).
- **`cms.backend.fin.hosting`: Detailansicht lädt alle Abos aller User**: [render.ts#L195-L198](../../fin/cms.backend.fin.hosting/render.ts#L195-L198).
- **`ops`: doppelte TXT/DMARC-Lookups**: [domain_monitor/lib/mail.ts#L147](../../ops/cms.backend.domain_monitor/lib/mail.ts#L147).
- **`wp` & `task` & `extras`**: N+1-Updates bei Bulk-Kommentar-Moderation ([wp_comments/plugin.ts#L29-L31](../../wp/cms.backend.cms.wp_comments/plugin.ts#L29-L31)), O(N²) Parent-Lookup im Tasks-Widget ([my.tasks/pub/widget.js#L29](../../task/cms.cont.my.tasks/pub/widget.js#L29)), Hintergrund-Tab-Polling ohne `document.hidden`-Prüfung in Dashboard- & Focus-Tiles ([dashboard.calendar/pub/main.js#L6-L9](../../extras/cms.cont.dashboard.calendar/pub/main.js#L6-L9) u. a.).
- **`fin.invoice`: unnecessary `document()` render on received (`in`) drafts** — [render.ts#L256](../../fin/cms.backend.fin.invoice/render.ts#L256) in `editor()` and [nodeApi.ts#L40](../../fin/cms.backend.fin.invoice/nodeApi.ts#L40) on save render `document(app, id)` unconditionally even when `direction === "in"` (unlike `detail()` at [render.ts#L393](../../fin/cms.backend.fin.invoice/render.ts#L393)), though received drafts have no preview iframe.
- **`fin.accounting.export`: synchronous ZIP and in-memory base64 export** — [export.ts#L43-L68](../../fin/cms.backend.fin.accounting.export/lib/export.ts#L43-L68) sequentially reads all receipt files into memory (`fs.bytes`) and runs synchronous `zipSync()`, before [nodeApi.ts#L12](../../fin/cms.backend.fin.accounting.export/nodeApi.ts#L12) base64-encodes the full archive into JSON.
- **`fin.subscription`: `resolve()` loads all owner subscriptions and plans for one ID** — [api.ts#L69-L72](../../fin/fin.subscription/api.ts#L69-L72) fetches `usr_id` for `:subscription`, then calls `subscriptions(ctx.app, owner)` and filters in JS instead of querying the single row.
- **`cms` upload helper: redundant canvas encode/decode round-trip** — [fileHelpers.mjs#L5-L7](../../module/cms/pub/js/fileHelpers.mjs#L5-L7) and [fileHelpers.mjs#L48-L54](../../module/cms/pub/js/fileHelpers.mjs#L48-L54): `scaleToArea()` encodes the resized `OffscreenCanvas` to a PNG blob and decodes it back into `<img>`, which `toBlob()` immediately redraws onto a second `OffscreenCanvas` and re-encodes.
- **`cms.backend.cms.seo.audit`: serial recursive tree traversal** — [audit.ts#L54-L71](../../module/cms.backend.cms.seo.audit/audit.ts#L54-L71) awaits `walk(page)` sequentially per child page, causing serial per-node queries across the entire site on every audit render.
- **`cms.backend.cms.tree`: N+1 child queries for collapsed nodes** — [mod.ts#L55-L58](../../module/cms.backend.cms.tree/mod.ts#L55-L58) calls `(await page.children({ type })).size` for every visible row just to render the expand/collapse toggle, instantiating child `Node`s even for collapsed branches.
- **`cms.backend.system`: sequential `diskUsage()` directory walk** — [storage.ts#L14-L24](../../module/cms.backend.system/parts/storage.ts#L14-L24) awaits `fs.size()` and recursive `walk()` calls sequentially per entry instead of batching concurrently.
- **`cms.cont.blog`: sequential per-child visibility and title checks** — [plugin.ts#L11-L29](../../module/cms.cont.blog/plugin.ts#L11-L29) sequentially awaits `isPublic()`, `isOnline()`, `isReadable()`, and `showTitle()` for every child page in order, even before checking synchronous `dated && !created`.
- **`cms.cont.search`: unbatched per-hit node/page and breadcrumb resolution** — [plugin.ts#L88-L100](../../module/cms.cont.search/plugin.ts#L88-L100) resolves node/page/access/section individually per matched row (including duplicate page IDs), and [plugin.ts#L121-L126](../../module/cms.cont.search/plugin.ts#L121-L126) checks breadcrumb readability and titles sequentially per hit.
- **`cms.frontend.search`: sequential N+1 queries per hit in `nodes()` and `files()`** — [search.ts#L79-L118](../../module/cms.frontend.search/search.ts#L79-L118) awaits `isReadable()`, `showTitle()`, `breadcrumb()`, `snippet()`, and per-file `page_file` queries sequentially per candidate instead of batching by matched IDs.
- **`cms.image`: synchronous layout reflow for `preload` images** — [cms-image.js#L41-L43](../../module/cms.image/pub/cms-image.js#L41-L43) calls `img.getBoundingClientRect()` synchronously during `cms_image.init()` when `preload` or `data-preload` is set, forcing a layout reflow during DOM insertion.
- **`cms.image_editor`: parses multipart files on every `POST` with a query string** — [plugin.ts#L78-L85](../../module/cms.image_editor/plugin.ts#L78-L85) awaits `ctx.req.files.editedImage` in the `route` hook before checking `ctx.req.query.file_id` (or moving to an `api` endpoint).
- **`cms.layout.houdini.2`: CSS `@import` stylesheet waterfall** — [main.css#L1](../../module/cms.layout.houdini.2/pub/main.css#L1) uses `@import url("../../cms.layout.houdini/pub/main.css")` instead of listing `"../cms.layout.houdini/pub/main.css"` in `cms.node.css`.
- **`cms.video_editor`: `#decodeAudio` duplicates full media `ArrayBuffer`** — [media.mjs#L256-L259](../../module/cms.video_editor/pub/media.mjs#L256-L259) passes `buf.slice(0)` to `decodeAudioData()`, doubling memory usage even though `buf` is unused afterwards.
- **`locale.currency`: `store()` runs ~160 updates without a transaction** — [rates.ts#L108-L119](../../module/locale.currency/lib/rates.ts#L108-L119) issues individual `table.update()` calls in a loop without `app.db.transaction()`.
- **`security`: `suspiciousPaths` allocates `new URL()` on every request** — [pathReports.ts#L44-L45](../../module/security/lib/pathReports.ts#L44-L45) parses `new URL(request.url)` in `request-start` for every request including static assets, unlike `serviceworker/plugin.ts`.
- **`auth.oauth.relay`: queries `oauth_provider` even when `sig` is empty** — [plugin.ts#L38-L40](../../ops/auth.oauth.relay/plugin.ts#L38-L40) always awaits `secrets(ctx.app)` before `signed()` checks `sig`, hitting the DB even on host-allowlisted or unsigned relay requests.
- **`cms.backend.cms.wp_media`: eager full-resolution images inside 200 closed `<dialog>`s** — [plugin.ts#L81](../../wp/cms.backend.cms.wp_media/plugin.ts#L81) and [plugin.ts#L88-L96](../../wp/cms.backend.cms.wp_media/plugin.ts#L88-L96) render up to 200 closed `<dialog>` elements containing full-resolution `<img>` tags without `loading=lazy`, triggering eager full-size fetches on page load.
- **`wp.adminbar`: unconditional queries on missing `wp_comment`/`wp_page_meta` tables** — [plugin.ts#L43-L57](../../wp/wp.adminbar/plugin.ts#L43-L57) runs queries against `wp_comment` and `wp_page_meta` with `.catch()` fallbacks on every frontend editor view even when those modules/tables are absent (and accesses `app.settings.identity` unconditionally).
- **`wp.acf`: `saveRelationships()` does sequential `access()` checks inside a write transaction** — [fields.ts#L111-L129](../../wp/wp.acf/fields.ts#L111-L129) awaits `cms(app).node(id).access()` sequentially per target while holding the write transaction ([plugin.ts#L73-L77](../../wp/wp.acf/plugin.ts#L73-L77)) and filters optimistic updates with `AND value = ...` on a `TEXT` column.
- **`wp.webhooks`: `NOT IN (... LIMIT 500)` cleanup `DELETE` on every delivery** — [mod.ts#L52](../../wp/wp.webhooks/mod.ts#L52) runs a full `DELETE FROM wp_webhook_log WHERE id NOT IN (... LIMIT 500)` after every webhook delivery.
