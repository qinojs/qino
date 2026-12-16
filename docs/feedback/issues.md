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

---

## Code-Review Issues

Review-Funde aus Codex, Claude, Gemini, Mistral und einem Security-Scan (zuletzt 2026-12-12 statisch gegen den Code abgeglichen). Vor jeder Umsetzung Code-Link, Reproduzierbarkeit und gewünschtes Verhalten prüfen.

- Wichtigkeit und Aufwand: 1–5 Sterne. Punkte = Wichtigkeit × (6 − Aufwand).
- Erledigtes wird gelöscht, nicht als „done“ markiert.
- Zurückgestelltes steht in [ideas.md](ideas.md#zurueckgestellt).

| Issue | Wichtigkeit | Aufwand | Punkte | Zeilen Code |
| --- | ---: | ---: | ---: | ---: |
| 330. `DbTable.ensure()` TOCTOU: parallele Erst-Writes werfen statt upzudaten | **** | ** | 16 | +20 |
| 292. Row-Cache sieht Writes per rohem SQL nicht | **** | *** | 12 | +30 |
| 299. Nicht abgewartete Session-Writes fehlen dem nächsten Request | *** | ** | 12 | +15 |
| 304. `fin`: Boolean-Settings ohne `isOn()`, Währungs-Check, MWST & Races | **** | *** | 12 | +60 |
| 305. `shop`: `vars.id`-Kollision, Stock/Rent-Lücken, Währung & Storno | **** | *** | 12 | +80 |
| 309. `DbFile`: `max: false` wird `true`, Cache-Leichen & Extension-Regex | *** | ** | 12 | +20 |
| 310. `SettingItem`: Skalar-Overwrite lässt verwaiste Kinder stehen | *** | ** | 12 | +15 |
| 313. Postgres `ILIKE`, `int4`-Overflow, `sequenceIssue()` & MySQL-Dialekte | *** | ** | 12 | +30 |
| 326. `shop`: Mengenrabatt-Vorschau, Versandfrei-Grenze & `quantity`-Prüfung | *** | ** | 12 | +25 |
| 331. `patch`-Migration: `required` ohne Default bricht Postgres-Boot dauerhaft | **** | *** | 12 | +15 |
| 332. Coupon: Double-Spend + Lost-Update auf `shop_coupon.value` | *** | ** | 12 | +15 |
| 333. `fin.payment.create()`: TOCTOU erzeugt zwei QR-Rechnungen pro Doppelklick | **** | *** | 12 | +10 |
| 340. Rohes `LIKE` statt `sqlSearch()` (Wildcards & Postgres Case-Sensitivity) | *** | ** | 12 | +25 |
| 342. Rejected-Promise-Caches ohne Eviction (`LangManager`, `shop`, `sandbox`) | *** | ** | 12 | +20 |
| 346. Cron plant dasselbe Wochenfenster mehrfach ein | **** | *** | 12 | +15 |
| 350. 32 öffentliche Dateien fehlen in 25 WP-Modulmanifesten | *** | ** | 12 | +32 |
| 258. App-Lifecycle bei Re-Init und Shutdown unvollständig | *** | *** | 9 | +100 |
| 315. `Node`: `#removeChild()`, Rejected-Promise-Cache & `scopeCache` | *** | *** | 9 | +30 |
| 316. `ai`: Tool-Bilder, Fal-Polling, Batch-Abbruch & Sleep-Race | *** | *** | 9 | +50 |
| 318. Timer-, Datei- und Stream-Leaks (`ai`, `cron`, `browser`, `fetch`-Bodies) | *** | *** | 9 | +35 |
| 319. Client-JS Crashes, Subpath-Bruch & verbleibende Leaks | *** | *** | 9 | +50 |
| 325. `fin.hosting`, `fin.invoice.inbox` & `fin.accounting`: `sync()` N+1, Alias & Export | *** | *** | 9 | +45 |
| 327. `ai`: `turn.ts` Cancel-Queue, `notes.ts` & `discover` Chunk-Limit | *** | *** | 9 | +30 |
| 334. `#freeze()`: Extra-Inserts ohne Transaktion → doppelte Zustellkosten | *** | *** | 9 | +10 |
| 335. CSRF-Token-Race: gemint pro Request, geschrieben debounced → dauerhafte 403er | *** | *** | 9 | +15 |
| 336. `allocate()` ohne Transaktion — halbe Zuordnungen als Dauerzustand | *** | *** | 9 | +5 |
| 343. Weitere Korrektheits-Bugs in Core, CMS & Modulen (Gemini-Durchgang) | *** | *** | 9 | +80 |
| 187. `initLog`-Dedup ist nicht race-frei | **** | **** | 8 | +120 |
| 286. Was `find_tools` findet, zählt nicht als `known` | ** | ** | 8 | +10 |
| 291. Newsletter-Platzhalter sperrt das OAuth-Login derselben Adresse | ** | ** | 8 | +5 |
| 323. Fehlende `fetch`-Timeouts in Payment- & anderen Modulen | ** | ** | 8 | +35 |
| 337. `reverse()`: Doppelstorno-Wettlauf bucht zweimal Gegenbuchung | ** | ** | 8 | +5 |
| 344. Browser-UI: `click` statt `submit`, Listener-Leak & Client-Races | ** | ** | 8 | +30 |
| 290. CMS-Suche schneidet vor dem Rechte-Filter ab | ** | *** | 6 | +20 |
| 321. Kleinere Einzel-Bugs in Core, Backend, IoT & Ops | ** | *** | 6 | +60 |
| 328. Weitere Nebenfunde in Core, CMS, IoT, Meta & Legacy | ** | *** | 6 | +80 |
| 345. `wp`-Module: URL-`?`-Anhang, Redirects/Media/Shop/Workflow/SEO | ** | *** | 6 | +60 |

### 330. `DbTable.ensure()` TOCTOU: parallele Erst-Writes werfen statt upzudaten

`ensure()` ist `SELECT 1 … ? update() : insert()` ([DbTable.ts#L189-L194](../../module/core/lib/db/DbTable.ts#L189-L194)). Zwei parallele Erst-Writes (z. B. `text_lang`, Session/Setting-Key) sehen beide „nicht da", beide INSERTen, der zweite fliegt auf allen 3 Dialekten mit rohem Constraint-Fehler. Vorschlag: dialektfähiger Upsert oder Duplicate-Key-Catch → `update(values)`.

### 292. Row-Cache sieht Writes per rohem SQL nicht

Die Identity-Map hält geladene Zeilen ohne Ablauf (`rowTtl = 0`, [DbTable.ts](../../module/core/lib/db/DbTable.ts#L280)) und wird nur über die `table:*-after`-Events invalidiert ([Db.ts](../../module/core/lib/db/Db.ts#L36)), also nur bei Writes über `DbTable`. Rund 120 Stellen schreiben per `db.exec` mit `UPDATE`/`DELETE`, z.B. `UPDATE usr SET iban` ([nodeApi.ts](../../fin/cms.backend.fin.invoice.inbox/nodeApi.ts#L60)) oder `UPDATE client SET usr_id = 0` ([plugin.ts](../../module/cms.cont.password_reset/plugin.ts#L21)). Eine noch referenzierte Zeile liefert danach den alten Wert; ob sie noch referenziert ist, entscheidet der GC (WeakRef). Nicht reproduzierbar.

Vorschlag: `db.exec` invalidiert die betroffene Tabelle als Ganzes (Tabellenname aus `sql.id()` im Fragment oder explizit). Vorher messen, ob `invalidateAll` pro Tabelle billig genug ist.

### 299. Nicht abgewartete Session-Writes fehlen dem nächsten Request

Jeder Request liest die `sess`-Zeile frisch aus der DB; ein Write auf `ctx.sess.data` landet erst nach einem `setTimeout(0)`. Löst eine schnelle API-Antwort sofort einen Folge-Request aus, fehlt ihm ein nicht abgewarteter Write — schreibt er selbst in die Session, überschreibt er ihn sogar mit dem alten Stand. Die bekannten Stellen (Step-up, geparkter Login, OAuth-Connect, Shop-Bestellung, Logout) warten inzwischen; jede künftige Stelle muss wieder daran denken.

Vorschlag: am Ende des Requests auf einen laufenden Session-Write warten — kostet nur Requests, die wirklich schreiben. item.js bietet dafür keine öffentliche API („warte auf den laufenden Write“), es bräuchte eine kleine neue. Vorher entscheiden.

### 304. `fin`: Boolean-Settings ohne `isOn()`, Währungs-Check, MWST & Races

- **Booleans:** [fin.subscription/mod.ts#L245-L247](../../fin/fin.subscription/mod.ts#L245-L247) & [fin.invoice.reminder/mod.ts#L22-L23](../../fin/fin.invoice.reminder/mod.ts#L22-L23) lesen persistierte Booleans ohne `isOn()` (`"false"` ist truthy).
- **Währung:** [fin.invoice/mod.ts#L423-L438](../../fin/fin.invoice/mod.ts#L423-L438) (`allocate()`/Bank-Match) und [cms.shop/plugin.ts#L86-L93](../../shop/cms.shop/plugin.ts#L86-L93) prüfen die Währung nicht.
- **MWST:** [fin.accounting.ch/mod.ts#L65-L72](../../fin/fin.accounting.ch/mod.ts#L65-L72) zählt unversteuerte `vatInput`-Ausgleiche in die Vorsteuer.
- **TOCTOU:** [fin.bank/mod.ts#L71-L89](../../fin/fin.bank/mod.ts#L71-L89) (doppelte Zahlung) & [fin.payment/mod.ts#L176-L189](../../fin/fin.payment/mod.ts#L176-L189) (doppelter Refund).
- **Sonstiges:** [fin.payment.qrbill/lib/reference.ts#L31-L34](../../fin/fin.payment.qrbill/lib/reference.ts#L31-L34) (Nicht-CH/LI-IBAN als QR-IBAN), [fin.subscription/mod.ts#L80-L81](../../fin/fin.subscription/mod.ts#L80-L81) (`usrId === 0` liefert alle Abos; negatives `interval_count` → Endlosschleife), [fin.accounting/mod.ts#L172-L192](../../fin/fin.accounting/mod.ts#L172-L192) (`reopen()`/`businessYear()`).

### 305. `shop`: `vars.id`-Kollision, Stock/Rent-Lücken, Währung & Storno

- **`vars.id`-Kollision:** [cms.backend.shop.products/plugin.ts#L119](../../shop/cms.backend.shop.products/plugin.ts#L119), [L151](../../shop/cms.backend.shop.products/plugin.ts#L151), [L247](../../shop/cms.backend.shop.products/plugin.ts#L247) überschreibt Produkt-ID mit Zeilen-ID (`NaN` bei Composite-Keys → Postgres-Crash).
- **Stock & Storno:** [cms.shop.stock/plugin.ts#L33-L56](../../shop/cms.shop.stock/plugin.ts#L33-L56) (keine Summenprüfung über Zeilen, Cart-Cancel-Inflation, Oversell-Race); [cms.backend.shop.orders/plugin.ts#L115-L122](../../shop/cms.backend.shop.orders/plugin.ts#L115-L122) erlaubt Un-Canceling (doppelte Rückbuchung); [cms.backend.shop/plugin.ts#L54-L56](../../shop/cms.backend.shop/plugin.ts#L54-L56) zählt Stornos bei Bestsellern.
- **Miete & Gutscheine:** [cms.shop.rent/plugin.ts#L54-L76](../../shop/cms.shop.rent/plugin.ts#L54-L76) (Doppelbuchung über Zeilen / ohne `data.rent`), [cms.cont.shop.rent/plugin.ts#L23-L24](../../shop/cms.cont.shop.rent/plugin.ts#L23-L24) (DST-Verschiebung); [cms.shop.coupon/plugin.ts#L38-L45](../../shop/cms.shop.coupon/plugin.ts#L38-L45), [L65-L68](../../shop/cms.shop.coupon/plugin.ts#L65-L68) (negativer Total/`-0`, Fixwährungspreise), [L78-L81](../../shop/cms.shop.coupon/plugin.ts#L78-L81) (Storno eines nie bestellten `cart` bucht `use.spent` trotzdem auf `shop_coupon.value` auf).
- **Währungen:** [cms.shop/lib/rows.ts#L369-L371](../../shop/cms.shop/lib/rows.ts#L369-L371) (Deaktivierung verfälscht Altbestellungen); [cms.backend.shop.settings/plugin.ts#L44-L48](../../shop/cms.backend.shop.settings/plugin.ts#L44-L48) (0 oder mehrere Hauptwährungen).

### 309. `DbFile`: `max: false` wird `true`, Cache-Leichen & Extension-Regex

[DbFileManager.ts#L196](../../module/core/lib/DbFileManager.ts#L196) (`max: false` → `true`, `undefined`-Optionen in URL), [L232-L244](../../module/core/lib/DbFileManager.ts#L232-L244) & [L307](../../module/core/lib/DbFileManager.ts#L307) (`remove()`/`extractText()` lassen Cache veraltet), [L155](../../module/core/lib/DbFileManager.ts#L155) / [File.ts#L14](../../module/core/lib/File.ts#L14) (Extension-Regex bei Verzeichnis-Punkten/punktlosen Namen).

### 310. `SettingItem`: Skalar-Overwrite lässt verwaiste Kinder stehen

[SettingItem.ts#L18-L34](../../module/core/lib/SettingItem.ts#L18-L34): Überschreiben eines Zweigs mit einem Skalar löscht bestehende Kind-Zeilen nicht, die den neuen Wert danach verdecken.

### 313. Postgres `ILIKE`, `int4`-Overflow, `sequenceIssue()` & MySQL-Dialekte

- [cms.backend.superuser.db.search/lib/search.ts#L6](../../module/cms.backend.superuser.db.search/lib/search.ts#L6), [L82-L84](../../module/cms.backend.superuser.db.search/lib/search.ts#L82-L84): `ILIKE` ohne `::text`-Cast auf `uuid`/`json`/`jsonb`.
- [cms.backend.superuser.db.cleanup/lib/sequences.ts#L16-L27](../../module/cms.backend.superuser.db.cleanup/lib/sequences.ts#L16-L27): `sequenceIssue()` übersieht frische Tabellen (`last_value IS NULL`).
- [iot.record/plugin.ts#L70-L72](../../iot/iot.record/plugin.ts#L70-L72), [write.ts#L25](../../iot/iot.record/lib/write.ts#L25): Postgres `int4`-Overflow bei `interval * 1000/2000`.
- [ai.stats/lib/stats.ts#L42](../../module/ai.stats/lib/stats.ts#L42): `fade()` erreicht auf MySQL/MariaDB durch Aufrundung nie `0`; [migrate_from_php/plugin.ts#L149-L154](../../meta/migrate_from_php/plugin.ts#L149-L154): MySQL-only `ALTER TABLE MODIFY COLUMN`.

### 326. `shop`: Mengenrabatt-Vorschau, Versandfrei-Grenze & `quantity`-Prüfung

- [cms.shop.price.discount/plugin.ts#L29-L45](../../shop/cms.shop.price.discount/plugin.ts#L29-L45): Mengenrabatt-Vorschau ignoriert angefragte Menge bei vollem Warenkorb.
- [cms.backend.shop.shipping/plugin.ts#L23-L42](../../shop/cms.backend.shop.shipping/plugin.ts#L23-L42) & [cms.shop.shipping.weight/plugin.ts#L24-L25](../../shop/cms.shop.shipping.weight/plugin.ts#L24-L25): Versandfrei-Grenze nutzt falsche Währungs-Dezimalstellen beim Insert und vergleicht Landeswährung direkt mit `order.goods()` (Bestellwährung).
- [cms.shop/api.ts#L121](../../shop/cms.shop/api.ts#L121), [L133](../../shop/cms.shop/api.ts#L133) & [lib/rows.ts#L221](../../shop/cms.shop/lib/rows.ts#L221): `Infinity` passiert `quantity > 0`, `NaN` passiert `Math.max(1, Math.trunc(NaN))`.

### 331. `patch`-Migration: `required` ohne Default bricht Postgres-Boot dauerhaft

Qino migriert Module immer mit `migrate(patch: true)` ([ModuleManager.ts#L380](../../module/core/lib/ModuleManager.ts#L380)). In `item.js` wird im `ALTER`-Pfad `required` zu `NOT NULL` ohne Default-Synthese ([pg/to-db.js#L154](file:///var/www/workplace/nuxodin/item.js/tools/schema/db/pg/to-db.js#L154)). Ein neues `required`-Feld ohne `default` auf einer nicht-leeren Postgres-Tabelle bricht jeden weiteren Boot. Vorschlag (in `item.js`): `ADD COLUMN … NOT NULL DEFAULT <neutral>` + `DROP DEFAULT`, oder `required` nur applikativ erzwingen.

### 332. Coupon: Double-Spend + Lost-Update auf `shop_coupon.value`

Der Deckel wird beim Berechnen aus `coupon.value` gelesen ([cms.shop.coupon/plugin.ts#L44](../../shop/cms.shop.coupon/plugin.ts#L44)), der Abzug erfolgt erst bei `shop:ordered` als Read-Modify-Write (`Math.max(0, value - spent)`, [L72-L75](../../shop/cms.shop.coupon/plugin.ts#L72-L75)). Zwei parallele `place()` bekommen beide den vollen Rabatt. Vorschlag: atomarer Abzug im `UPDATE` + Deckelprüfung beim Einfügen.

### 333. `fin.payment.create()`: TOCTOU erzeugt zwei QR-Rechnungen pro Doppelklick

`waiting`-SELECT und INSERT sind zwei Statements ([fin.payment/mod.ts#L105-L115](../../fin/fin.payment/mod.ts#L105-L115)). Zwei gleichzeitige Zahlstarts erzeugen zwei `pending`-Zahlungen mit gleicher Referenz. Vorschlag: Partial-Unique-Index über `ref+provider+method` (Schemaänderung → Rückfrage) oder Transaktion mit `ON CONFLICT`.

### 340. Rohes `LIKE` statt `sqlSearch()` (Wildcards & Postgres Case-Sensitivity)

[cms.backend.superuser.dbfiles/plugin.ts#L100](../../module/cms.backend.superuser.dbfiles/plugin.ts#L100), [cms.backend.cms.history/plugin.ts#L42](../../module/cms.backend.cms.history/plugin.ts#L42), [cms.backend.config.translate/plugin.ts#L44](../../module/cms.backend.config.translate/plugin.ts#L44), [cms.backend.superuser.requests.log/plugin.ts#L72](../../module/cms.backend.superuser.requests.log/plugin.ts#L72), [cms.backend.users/parts/list.ts#L19-L20](../../module/cms.backend.users/parts/list.ts#L19-L20), [cms.filebrowser/plugin.ts#L67](../../module/cms.filebrowser/plugin.ts#L67), [cms/api-exports.ts#L292-L298](../../module/cms/api-exports.ts#L292-L298), [cms.cont.dbtable/lib/query.ts#L193](../../module/cms.cont.dbtable/lib/query.ts#L193).

### 342. Rejected-Promise-Caches ohne Eviction (`LangManager`, `shop`, `sandbox`)

[LangManager.ts#L118](../../module/core/lib/LangManager.ts#L118) (`#indexes`), [cms.shop.price.discount/plugin.ts#L13-L14](../../shop/cms.shop.price.discount/plugin.ts#L13-L14) (`cached`), [sandbox/lib/quickjs.ts#L69-L70](../../module/sandbox/lib/quickjs.ts#L69-L70), [L119-L171](../../module/sandbox/lib/quickjs.ts#L119-L171) (auch Handle-Leak bei Init-Fehler).

### 346. Cron plant dasselbe Wochenfenster mehrfach ein

[nextRun()](../../module/cron/calendar.ts#L50) bestimmt die nächste Periode anhand des [Abschlusszeitpunkts](../../module/cron/scheduler.ts#L176). Läuft der Montagsjob dank `jitter` schon am Sonntag, landet er erneut im selben Fenster. Reproduziert mit `every: "week"`, `jitter: 43200`, UTC und `random: () => 0.2` ab 12.12.2026 mittags. Der erste Lauf fällt auf Sonntag 16:48, der nächste auf denselben Sonntag 20:38. Betroffen sind etwa [ticket](../../module/ticket/plugin.ts#L12) und [shorturl](../../module/shorturl/plugin.ts#L33).

Beim Weiterschalten die bereits bediente Sollperiode berücksichtigen. Auch Fenster über Tages- und Stundengrenzen testen.

### 350. 32 öffentliche Dateien fehlen in 25 WP-Modulmanifesten

[mirrorPub()](../../module/core/lib/ModuleManager.ts#L470) lädt für Remote-Module nur die in `manifest.files` aufgeführten Dateien. Im WP-Store fehlen 32 Einträge für Dateien unter `pub/`. Beispiel: [wp.workflow](../../wp/wp.workflow/plugin.ts#L78) bindet `pub/lock.js` ein, das [Manifest](../../wp/wp.workflow/manifest.json#L1) enthält keine Dateiliste. Lokale Installationen lesen direkt aus dem Modulordner und verdecken den Fehler.

Dateilisten ergänzen und beim Prüfen des Stores mit den ausgelieferten Dateien vergleichen.

### 258. App-Lifecycle bei Re-Init und Shutdown unvollständig

- `App.init()` hat keinen Schutz gegen Mehrfachaufruf ([App.ts](../../module/core/lib/App.ts#L121)). (Der ModuleManager überspringt gelinkte Module und bricht bei Fehlern das Signal ab — erledigt.)
- Fehler beim Laden der Locales werden nur geloggt und verhindern den Link nicht ([ModuleManager.ts](../../module/core/lib/ModuleManager.ts#L378)).
- `Symbol.asyncDispose` schliesst nur die Datenbank ([App.ts](../../module/core/lib/App.ts#L128)). Es fehlt ein Shutdown für Modul-Signale, Timer und Hintergrund-Writes (`Session.touch()`, `initLog`, Sprach-Write: [SessionManager.ts](../../module/core/lib/SessionManager.ts#L50), [init.ts](../../module/core/lib/ctx/init.ts#L47), [LangManager.ts](../../module/core/lib/LangManager.ts#L41)). Fire-and-forget bleibt, aber beim Shutdown/Test-Ende braucht es ein Warten auf offene Writes (früher Issue 189).

Vorschlag: Lifecycle und Fehlerverhalten für Locales festlegen; beim Shutdown Module abbrechen und Hintergrundarbeit vor dem DB-Close abschliessen.

### 315. `Node`: `#removeChild()`, Rejected-Promise-Cache & `scopeCache`

- [Node.ts#L706](../../module/cms/lib/Node.ts#L706) (`#removeChild()` lässt Platzhalter-Dateien zurück).
- [Node.ts#L279-L295](../../module/cms/lib/Node.ts#L279-L295), [L410-L431](../../module/cms/lib/Node.ts#L410-L431) (`#children`/`#files`/`#urls` cachen abgelehnte Promises dauerhaft); [CMS.ts#L52-L57](../../module/cms/lib/CMS.ts#L52-L57) (`clearCache()`/`clearUrlCache()` ignorieren `scopeCache`).

### 316. `ai`: Tool-Bilder, Fal-Polling, Batch-Abbruch & Sleep-Race

- [ai/lib/openai.ts#L51-L63](../../module/ai/lib/openai.ts#L51-L63) (`shown()` verliert Tool-Bilder bei folgendem Text-Tool-Ergebnis), [ai/lib/fal.ts#L62-L67](../../module/ai/lib/fal.ts#L62-L67) (Endlos-Polling bei Status ≠ `COMPLETED`), [ai/lib/openai.batch.ts#L24](../../module/ai/lib/openai.batch.ts#L24), [L42-L44](../../module/ai/lib/openai.batch.ts#L42-L44) (ein kaputtes JSON bricht gesamten Batch ab).
- [ai.agent.sleep/lib/sleep.ts#L165-L167](../../module/ai.agent.sleep/lib/sleep.ts#L165-L167), [L192-L231](../../module/ai.agent.sleep/lib/sleep.ts#L192-L231) (Merge/Apply-Races, hängender `"merge"`-Status), [ai.user_memory/plugin.ts#L74-L78](../../module/ai.user_memory/plugin.ts#L74-L78) (`usr_id = 0`/Crash ohne Request-Kontext), [cms.backend.ai.agents/plugin.ts#L481](../../module/cms.backend.ai.agents/plugin.ts#L481) (`SyntaxError` bei Nicht-JSON-Tool-Result).

### 318. Timer-, Datei- und Stream-Leaks (`ai`, `cron`, `browser`, `fetch`-Bodies)

[ai/lib/request.ts#L187-L208](../../module/ai/lib/request.ts#L187-L208) (60s-Timer bei `body === null`/Fehler, `res.clone()`-Pufferung), [ai.web/readers/fetch.ts#L40-L49](../../module/ai.web/readers/fetch.ts#L40-L49) (2 permanente Cache-Dateien/Seite), [cron/scheduler.ts#L150-L170](../../module/cron/scheduler.ts#L150-L170) (Abort-Listener), [browser/api.ts#L38-L40](../../module/browser/api.ts#L38-L40) (10-Min-Idle-Timer), [cms.backend.system/lib/instanceMarker.ts#L11-L22](../../module/cms.backend.system/lib/instanceMarker.ts#L11-L22) (Timer/Marker bei Startup-Abort), unverbrauchte `fetch()`-Response-Bodies (`res.body?.cancel()` fehlt): [ops/reporting/plugin.ts#L74-L81](../../ops/reporting/plugin.ts#L74-L81), [wp.webhooks/mod.ts#L32-L39](../../wp/wp.webhooks/mod.ts#L32-L39), [fin.payment.bitcoin/lib/provider.ts#L28](../../fin/fin.payment.bitcoin/lib/provider.ts#L28), [cms.filebrowser.pexels/plugin.ts#L34-L35](../../module/cms.filebrowser.pexels/plugin.ts#L34-L35), [core/lib/fileStream.ts#L32-L34](../../module/core/lib/fileStream.ts#L32-L34).

### 319. Client-JS Crashes, Subpath-Bruch & verbleibende Leaks

- [cms.frontend/pub/panel/widgets/sets.js#L6](../../module/cms.frontend/pub/panel/widgets/sets.js#L6) (hardcodet `/api/...`), [ApiClient.js#L86-L87](../../module/core/pub/js/ApiClient.js#L86-L87) (Crash bei JSON `null`-Error), [cms.frontend/pub/inline/dropPaste.js#L120](../../module/cms.frontend/pub/inline/dropPaste.js#L120) (`caretRangeFromPoint` bricht Firefox).
- Ausgeloggte `my.*`-Widgets (8× `cms.cont.my.*`, 4× `cms.cont.fin.my.*`, z.B. [cms.cont.my.emails/pub/main.js#L12-L79](../../module/cms.cont.my.emails/pub/main.js#L12-L79)), dauerhaft deaktivierte Buttons ([cms.cont.password_reset/pub/main.js#L12-L23](../../module/cms.cont.password_reset/pub/main.js#L12-L23), [cms.cont.shop.buy/pub/main.js#L14-L24](../../shop/cms.cont.shop.buy/pub/main.js#L14-L24)), Draft-Autosave-Crash ([cms.backend.fin.invoice/pub/main.js#L55](../../fin/cms.backend.fin.invoice/pub/main.js#L55)), Leaks ([b1_slideshow.js#L53-L58](../../cms-legacy/cms.cont.slideshow.schwups3/pub/b1_slideshow.js#L53-L58), `talk`-Doppelklick in [cms.backend.ai.chat/pub/main.js#L132-L141](../../module/cms.backend.ai.chat/pub/main.js#L132-L141)).

### 325. `fin.hosting`, `fin.invoice.inbox` & `fin.accounting`: `sync()` N+1, Alias & Export

- [fin.hosting/mod.ts#L103-L133](../../fin/fin.hosting/mod.ts#L103-L133): N+1 Subscription-Scans bei `sync()`; Alias-Owner-Wechsel umgeht Abo-Check; `kindIn()` matcht Hostname.
- [fin.invoice.inbox/lib/read.ts#L87](../../fin/cms.backend.fin.invoice.inbox/lib/read.ts#L87): IBAN nicht uppercased; [cms.backend.fin.accounting.export/lib/export.ts#L49-L50](../../fin/cms.backend.fin.accounting.export/lib/export.ts#L49-L50): Accounting-Export überschreibt doppelte Belegnamen und leert geschlossene GuV-Salden; kleine UX-Mismatches in [fin.subscription/nodeApi.ts#L72-L77](../../fin/cms.backend.fin.subscription/nodeApi.ts#L72-L77).
- [fin.accounting/lib/auto.ts#L137](../../fin/fin.accounting/lib/auto.ts#L137), [L174-L178](../../fin/fin.accounting/lib/auto.ts#L174-L178): `onPayment()` liest `invoice.paid` auf `payment:change`; läuft der Listener vor `fin.invoice`'s `allocate()`, wird `uncollectible` mit veraltetem `paid` ausgebucht.

### 327. `ai`: `turn.ts` Cancel-Queue, `notes.ts` & `discover` Chunk-Limit

[ai.agent/lib/turn.ts#L30-L89](../../module/ai.agent/lib/turn.ts#L30-L89) (Cancel gibt Session-Queue vor Cleanup-Writes frei), [ai.agent/lib/notes.ts#L46-L52](../../module/ai.agent/lib/notes.ts#L46-L52) (unbegrenztes Map-Wachstum in `told`), [ai.discover/lib/discover.ts#L101-L105](../../module/ai.discover/lib/discover.ts#L101-L105) (Chunk-Level-`limit: every.length` schneidet Multi-Chunk-Einträge ab), [ai.embed/mod.ts#L55-L57](../../module/ai.embed/mod.ts#L55-L57) (redundante `candidates()`-Query).

### 334. `#freeze()`: Extra-Inserts ohne Transaktion → doppelte Zustellkosten

[cms.shop/lib/rows.ts#L538-L561](../../shop/cms.shop/lib/rows.ts#L538-L561): Extra-Zeilen werden sofort per `insert` geschrieben, der Bestellstatus erst im späteren `db.flush()`. Bei Absturz dazwischen fügt ein erneutes `place()` die Extras (z. B. Zustellkosten) doppelt ein. Vorschlag: in dieselbe Transaktion ziehen.

### 335. CSRF-Token-Race: gemint pro Request, geschrieben debounced → dauerhafte 403er

[Ctx.ts#L74-L78](../../module/core/lib/ctx/Ctx.ts#L74-L78) mintet das Token lazy in debounced `sess.data` ([SessionManager.ts#L31](../../module/core/lib/SessionManager.ts#L31)). Parallele GETs auf eine frische Session erzeugen verschiedene Tokens; letzter Write gewinnt, andere Clients erhalten dauerhaft `403`. Vorschlag: Token beim Session-Erstellen/`regenerateId` synchron ins INSERT legen.

### 336. `allocate()` ohne Transaktion — halbe Zuordnungen als Dauerzustand

[fin.invoice/mod.ts#L417-L450](../../fin/fin.invoice/mod.ts#L417-L450): `DELETE FROM invoice_settlement`, Einfügungen und `settle()` inkl. `finalize()`-Netzwerkaufrufen laufen ohne `db.transaction`. Ein Fehler in der Mitte hinterlässt halbe Zuordnungen. Vorschlag: DB-Teil in `db.transaction`, Netzwerk danach.

### 343. Weitere Korrektheits-Bugs in Core, CMS & Modulen (Gemini-Durchgang)

- **Core/CMS:** [fs.ts#L136-L139](../../module/core/lib/fs.ts#L136-L139) (`mkdir` invalidiert negativ gecachte Eltern nicht), [cms/plugin.ts#L108-L110](../../module/cms/plugin.ts#L108-L110), [L182-L185](../../module/cms/plugin.ts#L182-L185) (`cms_nodeFilesZip` 403/404 Fallthrough & `dbFiles2Zip` Namenskollision/`.`), [cms/lib/sanitize.ts#L42](../../module/cms/lib/sanitize.ts#L42) (Protokoll-Regeln überschreiben sich), [cms.text/api.ts#L111-L119](../../module/cms.text/api.ts#L111-L119) (`sourceLang === "auto"` wählt letzte statt erste Sprache), [cms.templateParser/moduleTemplate.ts#L10](../../module/cms.templateParser/moduleTemplate.ts#L10) (`!r.ok`/Timeout) & [render.ts#L95](../../module/cms.templateParser/render.ts#L95) (`{{...}}` in Seitentiteln), [fileEditor/plugin.ts#L54-L56](../../module/fileEditor/plugin.ts#L54-L56) (Fehler liefern HTTP 200), [db.merge/lib/merge.ts#L14-L16](../../module/cms.backend.superuser.db.merge/lib/merge.ts#L14-L16) (`keyOf` wirft bei unbekannter Tabelle), [cms.backend.superuser.db/render.ts#L38](../../module/cms.backend.superuser.db/render.ts#L38) & [cms.cont.wp.reactions/plugin.ts#L52](../../wp/cms.cont.wp.reactions/plugin.ts#L52) (defektes `t\`${label}\``).
- **Module/Kontexte:** [sandbox.flow/mod.ts#L57-L65](../../module/sandbox.flow/mod.ts#L57-L65) (synchrones `view(e)` bricht Emittenten bei Zyklus/`BigInt`, `hosts(app)` ohne `Object.hasOwn`), [cms.versions/plugin.ts#L135](../../module/cms.versions/plugin.ts#L135) & [cms.cont.booking/nodeApi.ts#L16-L17](../../module/cms.cont.booking/nodeApi.ts#L16-L17) (ungefangene 500er bei ungültigem Float/Temporal), [cms.cont.form.fields/plugin.ts#L83](../../module/cms.cont.form.fields/plugin.ts#L83) (`NaN` → `null`), [migrate_from_php/migrateL1.ts#L132-L134](../../meta/migrate_from_php/migrateL1.ts#L132-L134) (`usr`-Renames auf allen Tabellen), [ai.agent.sleep/lib/sleep.ts#L215-L231](../../module/ai.agent.sleep/lib/sleep.ts#L215-L231) (doppelte IDs in `merge`/`forget`), [ai.chatgpt/lib/account.ts#L119-L121](../../module/ai.chatgpt/lib/account.ts#L119-L121) (`claims()` ohne `try/catch`), [cms.cont.jassen/hub.ts#L859](../../extras/cms.cont.jassen/hub.ts#L859) (`NaN` `tableIndex`, unbegrenzte `#tables`), [cms.backend.groups/nodeApi.ts#L53-L54](../../module/cms.backend.groups/nodeApi.ts#L53-L54) (case-sensitiver `username`), [locale.currency/nodeApi.ts#L20-L21](../../module/cms.backend.config.locale.currency/nodeApi.ts#L20-L21) (`Number.isFinite`), [social.mastodon/mod.ts#L34-L45](../../module/social.mastodon/mod.ts#L34-L45) (doppeltes `config(app)`), [cms.image_editor/plugin.ts#L78-L89](../../module/cms.image_editor/plugin.ts#L78-L89) & [cms.video_editor/plugin.ts#L104-L115](../../module/cms.video_editor/plugin.ts#L104-L115) (MIME-Prüfung, `NaN`, sequenzielle Loops), [cms.cont.login.password/plugin.ts#L60-L61](../../module/cms.cont.login.password/plugin.ts#L60-L61) / [cms.cont.trash/plugin.ts#L14-L21](../../module/cms.cont.trash/plugin.ts#L14-L21) / [cms.cont.not_found/plugin.ts#L32-L36](../../module/cms.cont.not_found/plugin.ts#L32-L36) / [cms.cont.image/plugin.ts#L40-L44](../../module/cms.cont.image/plugin.ts#L40-L44) (`isReadable`, Denylist, `cssLen`).

### 187. `initLog`-Dedup ist nicht race-frei

Die Log-Tabellen für URL und User-Agent werden per `SELECT` + `INSERT` ohne Unique-Constraint befüllt ([init.ts](../../module/core/lib/ctx/init.ts#L71), [dbschema.json](../../module/core/dbschema.json#L203), [dbschema.json](../../module/core/dbschema.json#L220)). Parallel entstehen dort weiterhin Duplikate (`log_ip` hat inzwischen `unique` + `.catch(find)` in [log_dict.test.ts](../../module/core/tests/log_dict.test.ts)).

Vorschlag: Unique-Index auf die Dedup-Spalten und ein dialektfähiges Upsert/Insert-Ignore mit `id`-Rückgabe.

### 286. Was `find_tools` findet, zählt nicht als `known`

Ein Tool, das der Agent mit `find_tools` gefunden hat ([tools.ts](../../module/ai.agent/lib/tools.ts#L42)), steht danach in seinem Kontext, zählt aber nicht als `known` ([context.ts](../../module/ai.agent/lib/context.ts#L49)). Recall schlägt es deshalb nochmals vor, und im Backend fehlt es unter `known`. Dasselbe gilt für `aiDiscover_tools_get`, falls der Agent das hat; aufrufen kann er Gefundenes aber nur, wenn es eines seiner Tools ist (`call_tool`).

Vorschlag: Das Ergebnis von `find_tools` vermerkt die Treffer als `known`, wie die Notizen.

### 291. Newsletter-Platzhalter sperrt das OAuth-Login derselben Adresse

Ein Newsletter-Abo legt einen inaktiven User mit verifizierter E-Mail an ([plugin.ts](../../module/cms.cont.newsletter/plugin.ts#L41)). Meldet sich dieselbe Person später per OAuth an, findet `contactOwner` den Platzhalter ([plugin.ts](../../module/auth.oauth/plugin.ts#L166)), `login()` lehnt den inaktiven User ab: „oauth login denied" statt eines Kontos, auch mit `auto_create`. Der Passwort-Reset schickt aus demselben Grund keinen Link.

Zu entscheiden: darf ein Login über einen Provider einen Platzhalter ohne Passwort aktivieren? Gruppen sind allgemein (Newsletter ist eine), der Platzhalter ist also ein echter User.

### 323. Fehlende `fetch`-Timeouts in Payment- & anderen Modulen

- Payment-Provider: [fin.payment.stripe/lib/provider.ts#L31](../../fin/fin.payment.stripe/lib/provider.ts#L31) (und Geschwister-Provider): ausgehende HTTP-Aufrufe ohne Timeout; `stripe` `sync()` fehlt `external_id`-Guard, `paypal` parst JSON ungeschützt ([paypal/lib/provider.ts#L120](../../fin/fin.payment.paypal/lib/provider.ts#L120)).
- Weitere Module ohne `AbortSignal.timeout(...)`: [auth.oauth/lib/provider.ts#L19](../../module/auth.oauth/lib/provider.ts#L19), [L130](../../module/auth.oauth/lib/provider.ts#L130) (OIDC-Discovery/Token/Userinfo), [messaging.telegram/lib/bot.ts#L28](../../module/messaging.telegram/lib/bot.ts#L28), [messaging.sms/lib/provider.ts#L66](../../module/messaging.sms/lib/provider.ts#L66), [locale.geoip/lib/sources.ts#L31](../../module/locale.geoip/lib/sources.ts#L31) (auch ohne `res.body?.cancel()`), [locale.currency/lib/rates.ts#L104](../../module/locale.currency/lib/rates.ts#L104), [ai.chatgpt/lib/account.ts#L98](../../module/ai.chatgpt/lib/account.ts#L98), [cms.filebrowser.pexels/plugin.ts#L34](../../module/cms.filebrowser.pexels/plugin.ts#L34).

### 337. `reverse()`: Doppelstorno-Wettlauf bucht zweimal Gegenbuchung

[fin.accounting/mod.ts#L88-L106](../../fin/fin.accounting/mod.ts#L88-L106): Der „bereits storniert"-Check läuft ausserhalb der Transaktion (reines Doppelklick-Fenster; niedrig).

### 344. Browser-UI: `click` statt `submit`, Listener-Leak & Client-Races

- `click` statt `submit`: [cms.backend.superuser.security.oauth_server/pub/main.js#L7-L16](../../module/cms.backend.superuser.security.oauth_server/pub/main.js#L7-L16), [cms.backend.system.health/pub/main.js#L36-L51](../../module/cms.backend.system.health/pub/main.js#L36-L51).
- [cms.backend.newsletter/pub/main.js#L4](../../module/cms.backend.newsletter/pub/main.js#L4), [L24](../../module/cms.backend.newsletter/pub/main.js#L24) (`visibilitychange` ohne `{ signal }`), [wp.backend_ux/pub/ux.js#L34-L52](../../wp/wp.backend_ux/pub/ux.js#L34-L52) (parallele `fetch()` ohne Abort/Sequenz), [cms.cont.fin.my.invoices/pub/main.js#L90-L92](../../fin/cms.cont.fin.my.invoices/pub/main.js#L90-L92) (`tab === null` bei geblocktem Popup), [wp.adminbar/pub/bar.js#L67](../../wp/wp.adminbar/pub/bar.js#L67) (`?`-Anhang), [cms.backend.calendar/pub/dashboard.js#L25-L27](../../module/cms.backend.calendar/pub/dashboard.js#L25-L27) (`Intl.DateTimeFormat` in Schleife).

### 290. CMS-Suche schneidet vor dem Rechte-Filter ab

`cms.cont.search` holt Titel und Texte mit `LIMIT 100` bzw. `200` und filtert erst danach nach `searchable`, Leserecht und `startPage` ([plugin.ts](../../module/cms.cont.search/plugin.ts#L78)). Auf einer grossen Site findet eine Suche in einem Bereich (oder als User mit wenig Rechten) so womöglich nichts, obwohl es Treffer gibt.

Vorschlag: `searchable` und den Teilbaum von `startPage` schon im SQL einschränken; das Leserecht bleibt nachgelagert.

### 321. Kleinere Einzel-Bugs in Core, Backend, IoT & Ops

[api/types.ts#L42](../../module/core/lib/api/types.ts#L42) (`RESERVED` fehlt `"paramSchema"`), [api/invoke.ts#L21-L22](../../module/core/lib/api/invoke.ts#L21-L22) (Prototype-Lookup), [Emitter.ts#L26-L29](../../module/core/lib/Emitter.ts#L26-L29) & [c1.js#L56](../../module/core/pub/js/c1.js#L56) (`off()` während Dispatch), [crypto.ts#L34](../../module/core/lib/crypto.ts#L34) (`uid` max 22) & [L75-L87](../../module/core/lib/crypto.ts#L75-L87) (`grant.verify` legt `grantKey` bei Probe an), [core/healthChecks.ts#L251](../../module/core/healthChecks.ts#L251) (löscht Remote-`pub/`), [dbfiles.transform/plugin.ts#L83-L209](../../module/cms.backend.superuser.dbfiles.transform/plugin.ts#L83-L209) (Importzeit-Cache), [messaging.telegram/render.ts#L128-L129](../../module/cms.backend.superuser.messaging.telegram/render.ts#L128-L129) (`c.username`-Kollision), [system.api/plugin.ts#L27-L35](../../module/cms.backend.system.api/plugin.ts#L27-L35) (async `access()`), [newsletter/render.ts#L258-L262](../../module/cms.backend.newsletter/render.ts#L258-L262) (`!failed`), [translate/nodeApi.ts#L63-L66](../../module/cms.backend.config.translate/nodeApi.ts#L63-L66) (unawaited Write), [cms.module/plugin.ts#L139](../../module/cms.backend.cms.module/plugin.ts#L139) (`r.username` statt `usr_id`), [iot.record/plugin.ts#L52-L56](../../iot/iot.record/plugin.ts#L52-L56) (`iot:change`-Duplikate), [domain_monitor/lib/check.ts#L189-L190](../../ops/cms.backend.domain_monitor/lib/check.ts#L189-L190) (case-sensitiver SAN), [hosting/host/helper.ts#L65-L66](../../ops/cms.backend.hosting/host/helper.ts#L65-L66) (`parseSs()`/`addresses()`).

### 328. Weitere Nebenfunde in Core, CMS, IoT, Meta & Legacy

[contacts.ts#L73-L83](../../module/core/lib/contacts.ts#L73-L83) (`addContact` TOCTOU), [xlsx.ts#L12-L30](../../module/core/lib/sheet/xlsx.ts#L12-L30) (Allokationen), [pdfDecode.ts#L15](../../module/core/lib/transform/transformers/pdfDecode.ts#L15) (fehlendes `magick.available()`), [svgDecode.ts#L18](../../module/core/lib/transform/transformers/svgDecode.ts#L18) (`ratio()`-Regex), [qino.js#L9-L17](../../module/core/pub/js/qino.js#L9-L17) (frühes Freeze), [SettingsEditor.mjs#L80-L109](../../module/core/pub/js/SettingsEditor.mjs#L80-L109) (Debounce/`#load`-Race), [ddConts.js#L25-L38](../../module/cms.frontend/pub/inline/ddConts.js#L25-L38) (Drag-Drop), [vers.mjs#L42-L46](../../module/cms.versions/pub/vers.mjs#L42-L46) (Null-Derefs), [cms.cont.form.fields/plugin.ts#L63-L75](../../module/cms.cont.form.fields/plugin.ts#L63-L75) (Pflicht-File ohne Meldung), [cms.cont.table/nodeApi.ts#L13-L78](../../module/cms.cont.table/nodeApi.ts#L13-L78) & [widget.js#L42-L44](../../module/cms.cont.table/pub/widget.js#L42-L44) (Ghost-Daten/Race), [emailguard/plugin.ts#L54-L55](../../module/emailguard/plugin.ts#L54-L55) (ungerade `"`), [browser/lib/proxy.ts#L37-L40](../../module/browser/lib/proxy.ts#L37-L40) (DNS-Disconnect), [iot.virtual/plugin.ts#L12-L27](../../iot/iot.virtual/plugin.ts#L12-L27) (deaktivierte Provider), [iot.homeassistant/connection.ts#L344-L349](../../iot/iot.homeassistant/connection.ts#L344-L349) (Startup-Race), [migrate_from_php/accounting/import.ts#L177](../../meta/migrate_from_php/accounting/import.ts#L177) (Crash ohne `accounting1_abo1`), [gallery.photoswipe1/plugin.ts#L31-L47](../../cms-legacy/cms.cont.gallery.photoswipe1/plugin.ts#L31-L47) (ImageMagick pro Request), [cms.cont.redirect/plugin.ts#L93-L98](../../module/cms.cont.redirect/plugin.ts#L93-L98) (`u2-alert` ohne `u2.assets()`), [cms.backend.ai.agents/pub/main.css#L9-L22](../../module/cms.backend.ai.agents/pub/main.css#L9-L22) (`start`-Role nicht klappbar), Admin-Perf: [superuser.module/stores.ts#L159](../../module/cms.backend.superuser.module/stores.ts#L159), [superuser.db.score/render.ts#L36-L41](../../module/cms.backend.superuser.db.score/render.ts#L36-L41), [cms.backend.ai/render.ts#L186-L254](../../module/cms.backend.ai/render.ts#L186-L254), [cms.backend.ai/lib/sources.ts#L258-L262](../../module/cms.backend.ai/lib/sources.ts#L258-L262), [ai/lib/batch.ts#L64](../../module/ai/lib/batch.ts#L64).

### 345. `wp`-Module: URL-`?`-Anhang, Redirects/Media/Shop/Workflow/SEO

- `?`-Anhang an `page.url()` (doppeltes `?` bei `?cmspid=`): [wp_posts#L143](../../wp/cms.backend.cms.wp_posts/plugin.ts#L143), [wp_seo_audit#L104](../../wp/cms.backend.cms.wp_seo_audit/plugin.ts#L104), [wp_translations#L84](../../wp/cms.backend.cms.wp_translations/plugin.ts#L84), [wp_taxonomy#L115](../../wp/cms.backend.cms.wp_taxonomy/plugin.ts#L115), [wp.reusable#L118](../../wp/cms.cont.wp.reusable/plugin.ts#L118), [wp.taxonomy#L70](../../wp/cms.cont.wp.taxonomy/plugin.ts#L70), [wp.author#L50](../../wp/cms.cont.wp.author/plugin.ts#L50).
- [wp.seo/plugin.ts#L21](../../wp/wp.seo/plugin.ts#L21) (`searchPageIds` ohne Invalidierung), [cms.cont.wp.breadcrumb/plugin.ts#L61](../../wp/cms.cont.wp.breadcrumb/plugin.ts#L61) (CSS-Backslash-Escaping), [wp.redirects/plugin.ts#L193](../../wp/wp.redirects/plugin.ts#L193) (500 bei bestehender Zeile), [cms.backend.cms.wp_media/plugin.ts#L54](../../wp/cms.backend.cms.wp_media/plugin.ts#L54) (`page_file` statt `dbFile.used()`), [wp.shop_extras/plugin.ts#L34-L47](../../wp/wp.shop_extras/plugin.ts#L34-L47) (bedingungsloses `usr_grp.delete()`), [cms.cont.wp.reusable/plugin.ts#L46](../../wp/cms.cont.wp.reusable/plugin.ts#L46) (unescaped `title`), [wp.workflow/plugin.ts#L56-L59](../../wp/wp.workflow/plugin.ts#L56-L59) (N+1 auf `?wp_preview=`), [wp_taxonomy#L22-L37](../../wp/cms.backend.cms.wp_taxonomy/plugin.ts#L22-L37) (Parent-Zyklus), [wp.reactions#L43-L45](../../wp/cms.cont.wp.reactions/plugin.ts#L43-L45) (TOCTOU), [domain_monitor/plugin.ts#L52-L58](../../ops/cms.backend.domain_monitor/plugin.ts#L52-L58) (Legacy-Rename in `install()`).
