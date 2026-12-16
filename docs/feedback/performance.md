# Performance — Open Optimizations

Remaining server and frontend/browser performance improvements measured against `mini` (`starter.cms` + `cms.layout.standard.2`, Bun + SQLite WAL, Chrome Mobile 4G 1.6 Mbps / 75 ms RTT).

## Frontend / Browser

1. **Enable bfcache via `Cache-Control: no-cache` on public GETs (`!ctx.user`)**  
   `qino/module/core/lib/App.ts:214` currently sets `no-cache, no-store` on all HTML responses, which disables Chrome bfcache. Switching unauthenticated GET responses to `no-cache` enables `pageshow.persisted === true` (**0 ms** back/forward navigation).
2. **Do not load `cms/pub/js/cms.js` for anonymous visitors**  
   `qino/module/cms.layout.standard.2/plugin.ts:32` (and other layouts) unconditionally adds `cms.js`, even though `cms.frontend` already loads it in edit mode. Removing it for anonymous visitors saves **−16 KB, −5 requests, 0 ms JS** (and drops `<script type=importmap>` + `<script id=qino-data>` when no other scripts are present).
3. **Drop `u2/auto.js` in finished layouts**  
   `qino/module/cms.layout.standard.2/plugin.ts:28` — loads `projects.json` (14.1 KB) and attaches a global `MutationObserver`. Removing it saves **−24 KB, −10 requests** (Load `618 ms → 547 ms`).
4. **Bundle and minify u2 CSS into a single stylesheet**  
   Replaces 7+ separate CSS requests with one file: **−76 ms FCP / −352 ms Load** on Mobile 4G.
5. **Tone down expensive u2 CSS rules**  
   `hyphens: auto`, `text-wrap: pretty/balance`, `:has(+...)`, `* { line-height: var(--line-height) }`, `transition: all`, and `backdrop-filter: blur` (`standard.1`). On large pages (1,700 DOM nodes), removing these reduced Chrome Layout time by **−27%** and Style Recalc by **−15%**.
6. **HTTP compression (gzip / brotli)**  
   If not handled by a reverse proxy (e.g. Caddy), compressing HTML/CSS/JS reduces transfer size by **−52% to −65%**.
7. **Omit `qcms-id` / `qcms-mod` / `qcms-name` outside edit mode**  
   `qino/module/cms/lib/Node.ts:194-204` — saves ~0.4–1.5 KB of HTML per page (verify no frontend CSS/JS selects on these attributes first).

## Server (Live Rendering)

1. **Only populate `csrfToken` in `App.ts` when scripts are present**  
   `qino/module/core/lib/App.ts:204-208` reads `ctx.csrfToken` unconditionally, triggering an extra `UPDATE sess` for new visitors even on script-free pages (e.g. `cms.layout.fast`).
2. **Parallelize `CMS.filter()` and `hreflang` URL generation**  
   - `qino/module/cms/lib/CMS.ts:151-161`: sequential `for ... await` over child nodes (`isReadable()`, `access()`, `title()`).
   - `qino/module/cms/lib/render.ts:59-60`: sequential `for (const l of langs) await speaker.url(l)` for `rel="alternate"` links.
3. **Lazy session & lazy client on anonymous cookieless GETs**  
   `qino/module/core/lib/SessionManager.ts`, `qino/module/core/lib/ctx/init.ts:24-33` — currently runs 2 blocking DB `INSERT`s (`client` + `sess`) for every first-time visitor or bot. Deferring until write/auth cuts **−50% cold p95 / +39% cold req/s** (adds complexity in `core`).
4. **Access-log batching (with lazy `ctx.logId`)**  
   `qino/module/core/lib/ctx/init.ts:57-101` — each request runs a background `INSERT INTO log`, contending on the SQLite write lock. Batching yields **+38% warm throughput / −45% concurrent p95** on SQLite (higher complexity in `core`).

---

## Code-Review Performance Issues

| Issue | Wichtigkeit | Aufwand | Punkte | Zeilen Code |
| --- | ---: | ---: | ---: | ---: |
| 298. Browser-Seiten laden mehr JS als sie brauchen | **** | *** | 12 | ±0 |
| 306. 3 DB-Queries pro anonymem Request nach Session-Ablauf | **** | *** | 12 | +20 |
| 338. Unbegrenzte `arrayBuffer()`-Puffer & prozessweite `Map`-Caches | *** | ** | 12 | +50 |
| 317. Ungecachte Disk-I/O & `magick identify` im Request-Pfad | *** | *** | 9 | +40 |
| 341. Request-Pfad & N+1 in CMS/Core (`Node.html`, `dbfiles`, `dbtable`, `Intl`, DNS) | *** | *** | 9 | +50 |
| 171. CMS-Baum macht N+1-Queries | **** | **** | 8 | +140 |
| 351. Produktversand fragt Tarife einzeln pro Warenkorbposition ab | ** | ** | 8 | +10 |
| 192. Jeder neue Besucher erzeugt eine Client-Zeile | ** | *** | 6 | +60 |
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

[login.ts#L39-L45](../../module/core/lib/auth/login.ts#L39-L45), [L64-L69](../../module/core/lib/auth/login.ts#L64-L69), [L154-L156](../../module/core/lib/auth/login.ts#L154-L156): Bleibt `client.usr_id` bei `save_login = false` gesetzt, prüft jeder anonyme Folgerequest erneut gegen die DB; Remember-Me greift zudem nicht für passwort-/usernamelose Accounts.

### 338. Unbegrenzte `arrayBuffer()`-Puffer & prozessweite `Map`-Caches

- Chunked-`res.arrayBuffer()` ohne Streaming-Limit vor Grössenprüfung: [ai.web/readers/fetch.ts#L28-L31](../../module/ai.web/readers/fetch.ts#L28-L31), [uncdn/plugin.ts#L66-L67](../../module/uncdn/plugin.ts#L66-L67).
- Unbegrenzte `Map`-Caches ohne Eviction: [locale.currency/lib/rates.ts#L72-L86](../../module/locale.currency/lib/rates.ts#L72-L86) (`days`), [cms.cont.map.openstreet/lib/geocode.ts#L35](../../module/cms.cont.map.openstreet/lib/geocode.ts#L35) (`misses`), [cms.templateParser/mod.ts#L11-L23](../../module/cms.templateParser/mod.ts#L11-L23) (Remote-Templates), [cms.image/imageData.ts#L10](../../module/cms.image/imageData.ts#L10) (`read`-Map).
- [ops/cms.backend.hosting.backup/host/helper.ts#L449-L465](../../ops/cms.backend.hosting.backup/host/helper.ts#L449-L465), [L774](../../ops/cms.backend.hosting.backup/host/helper.ts#L774), [L791](../../ops/cms.backend.hosting.backup/host/helper.ts#L791): unbegrenzter `restic`-NDJSON-Puffer, fehlende Timeouts/Body-Cancels, ungeclearter 30s-Timer.

### 317. Ungecachte Disk-I/O & `magick identify` im Request-Pfad

[cms.image/imageData.ts#L24-L60](../../module/cms.image/imageData.ts#L24-L60) (Disk-I/O & SVG-Parsing pro `<cms-image>`), [FileTransformer.ts#L139-L190](../../module/core/lib/transform/FileTransformer.ts#L139-L190) & [gifGuard.ts#L13](../../module/core/lib/transform/transformers/gifGuard.ts#L13) (tmpDir + `magick identify` auch bei unbearbeiteten `/dbFile/`-Requests).

### 341. Request-Pfad & N+1 in CMS/Core (`Node.html`, `dbfiles`, `dbtable`, `Intl`, DNS)

- [cms/lib/Node.ts#L180](../../module/cms/lib/Node.ts#L180): `await fs.isFile(mod.data + "pub/main.css")` pro gerendertem Node im Request-Pfad.
- [cms.backend.superuser.dbfiles/plugin.ts#L116-L118](../../module/cms.backend.superuser.dbfiles/plugin.ts#L116-L118): N+1 `await f.used()` über 1000 Zeilen trotz bereits berechneter `COUNT(*)`-Subqueries.
- [cms.cont.dbtable/lib/query.ts#L54-L60](../../module/cms.cont.dbtable/lib/query.ts#L54-L60), [L113](../../module/cms.cont.dbtable/lib/query.ts#L113) (`boolean` auf Postgres → `"text"`, `listTables()` pro Render); [cms.cont.dbrow/plugin.ts#L35-L38](../../module/cms.cont.dbrow/plugin.ts#L35-L38) (doppeltes `Query.of(node)`).
- [cms.backend.fin/mod.ts#L14](../../fin/cms.backend.fin/mod.ts#L14) & [locale.currency/mod.ts#L26-L39](../../module/locale.currency/mod.ts#L26-L39) (ungecachtes `new Intl.NumberFormat`); [cms.cont.my.clients/plugin.ts#L40-L45](../../module/cms.cont.my.clients/plugin.ts#L40-L45), [L70](../../module/cms.cont.my.clients/plugin.ts#L70) (neuer `Resolver` pro IP & blockierendes Reverse-DNS im HTML-Render).

### 171. CMS-Baum macht N+1-Queries

Alle Tree-Serialisierer laufen über `treeToJson()`, das Kinder, Titel und Access pro Node einzeln lädt ([api-exports.ts](../../module/cms/api-exports.ts#L26), [Node.ts](../../module/cms/lib/Node.ts#L92)).

Vorschlag: Teilbäume ebenenweise laden, Titel/Access gebündelt holen oder die Caches vorfüllen.

### 351. Produktversand fragt Tarife einzeln pro Warenkorbposition ab

[shippingProvider.cost()](../../shop/cms.shop.shipping.product/plugin.ts#L25) wartet pro Position auf eine eigene Tarifabfrage, auch bei wiederholter Produkt-ID. Die relevanten Staffeln gesammelt laden und pro Position die höchste erreichte Mindestmenge wählen. Zwei Positionen desselben Produkts mit verschiedenen Mengen sowie Mengen unter der ersten Staffel testen.

### 192. Jeder neue Besucher erzeugt eine Client-Zeile

Jeder Request ohne `cid` legt sofort eine `client`-Zeile an ([init.ts](../../module/core/lib/ctx/init.ts#L9), [init.ts](../../module/core/lib/ctx/init.ts#L19)). Aufräumen gibt es nur als manuelle Health-Action ([healthChecks.ts](../../module/cms.backend.system/healthChecks.ts#L168)).

Vorschlag: Client lazy anlegen oder automatische Aufbewahrungsfrist für anonyme Clients.

### 322. N+1-Queries & blockierende Aufrufe in Modulen

[cms.accessRules/plugin.ts#L42-L60](../../module/cms.accessRules/plugin.ts#L42-L60), [DbTextManager.ts#L58-L67](../../module/core/lib/DbTextManager.ts#L58-L67), [cms.shop.mail/plugin.ts#L62-L65](../../shop/cms.shop.mail/plugin.ts#L62-L65) (blockierender SMTP), [cms.shop.minimum/plugin.ts#L22-L28](../../shop/cms.shop.minimum/plugin.ts#L22-L28), [cms.shop.options/plugin.ts#L15-L20](../../shop/cms.shop.options/plugin.ts#L15-L20), [cms.cont.shop.cart/plugin.ts#L30-L31](../../shop/cms.cont.shop.cart/plugin.ts#L30-L31), [cms.cont.dbtable/lib/types.ts#L94-L108](../../module/cms.cont.dbtable/lib/types.ts#L94-L108), sequenzielle `await t` in ~12 `cms.cont.my.*`-Skripten ([cms.cont.my.totp/pub/main.js#L17-L33](../../module/cms.cont.my.totp/pub/main.js#L17-L33)), [cms.cont.login.password/plugin.ts#L40-L41](../../module/cms.cont.login.password/plugin.ts#L40-L41), [serviceworker/plugin.ts#L21-L24](../../module/serviceworker/plugin.ts#L21-L24), [ai.agent/lib/context.ts#L83-L85](../../module/ai.agent/lib/context.ts#L83-L85), [ai.user_memory/plugin.ts#L63-L70](../../module/ai.user_memory/plugin.ts#L63-L70), [translate.export/plugin.ts#L48-L54](../../module/cms.backend.config.translate.export/plugin.ts#L48-L54).
