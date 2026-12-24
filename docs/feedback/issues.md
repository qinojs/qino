# qino Feedback

Gaps, bugs and friction found while using qino.

- Link where it was found; hit again → add the location (upvote), raise priority if needed
- Done → delete right away
- Keep it short, no history

- **Der Deno-Testtask deckt Sites nicht mit den nötigen Rechten ab.** Unter Deno 2.9.9 scheitern mit den [Projektflags](../../deno.json#L140) Tests für [Unix-Sockets](../../ops/sites/tests/sites.test.ts#L74), [Symlinks](../../ops/sites/tests/sites.test.ts#L234) und [SQLite-Kopien](../../ops/sites/lib/Pool.ts#L407). Mit `deno test -A` bestehen sie.
- **Sites meldet nach dem Schliessen der Datenbank weitere Schreibzugriffe.** In den [Sites-Tests](../../ops/sites/tests/sites.test.ts#L146) protokolliert Deno trotz bestandener Tests `database is not open` für Session-Updates und Fehlerberichte. Ausstehende Hintergrundarbeiten beim [Beenden der App](../../ops/sites/lib/Pool.ts#L244) prüfen.
- **Fehlerberichte können in der falschen App landen.** [reportingApp](../../module/error_report/plugin.ts#L145) nimmt ohne Request die zuerst registrierte App. [addReport](../../module/error_report/plugin.ts#L141) schreibt dann Meldung und Backtrace in deren Datenbank. Den Bericht nur im Prozesslog zu lassen ist keine Lösung, Fehler müssen zentral auswertbar bleiben. Mit dem echten Reporter-Hook unter Bun und zwei simulierten Apps geprüft. Nach Umkehr der Startreihenfolge wechselte auch die Ziel-App.
- **Server-Status listet Dateipfade aller Apps.** Der [prozessweite Dateicache](../../module/core/lib/serveFile.ts#L69) wird [vollständig ausgegeben](../../module/cms.backend.superuser.state/plugin.ts#L41), inklusive Größe und letztem Zugriff. Die Ansicht kennt die aktuelle App, benutzt sie hier nur für Übersetzungen. Bei gemeinsamem Betrieb nur eindeutig zugeordnete Einträge zeigen oder die Pfadliste weglassen.
- **Fresh install without `core.url` dies in `app.init()`**: a starter that sends mail during install (demo with `starter.shop`: order confirmations) reaches `messaging/lib/unsubscribe.ts:25` → `app.url()` throws "core.url is not set" and init aborts half-way; the site then answers 500. Hit with `demo/server.ts` on a new local DB without `QINO_URL` (the demo sets `core.url` only after init). The route hook fills it on the first request, but init comes first.
- **WXR import still drops parts of real WP sites** (`wp/wp.import/mod.ts`, hit with `projects/wp-compare`, WP 7.2 + popular plugins):
  - WooCommerce: a sale keeps only the sale price (the regular one is lost), attributes as such are not taken (only as variant names), units are assumed kg/cm (the WC options are not in a WXR).
  - `page_on_front` / `page_for_posts` are not in a WXR: the front page is only found when it replaces a same-titled page; the posts page is the site's blog, else the one page left empty (two empty pages: no guess).
  - Shortcodes other than `[contact-form-7]`, `[caption]`, `[embed]` stay raw text; Elementor: only heading, text, image, button, html, divider, video widgets.
  - Polylang: a translation fills the original's text blocks in order; forms, embeds and ACF blocks keep the original's language. WPML is not read.
- **`bun install` fails for a project depending on `file:…/qinojs/qino`**: `@std/assert@npm:@jsr/std__assert` → 404 from registry.npmjs.org (jsr packages need the jsr npm registry). Hit in `projects/wp-compare/qino`; worked around with a symlink in `node_modules/@qino/`.
- **Adding a language after setup leaves existing pages without URLs in it**: links fall back to `?cmspid=`. Hit in `projects/wp-compare` (starter in en, then `core.langs("de")`). Again in `projects/sites.schwups.ch` and [sites](../../ops/sites/lib/owner.ts) (both call `urlsGen` themselves now): [cms](../../module/cms/plugin.ts#L160) fills in a language at the next start only, and not at all once a single page has an address in it.
- **Daily backup cannot copy the databases of a pool of sites**: the helper runs `sqlite3 .backup` as the user named like the project, but `sites/` belongs to `sites-pool` (0700). Only the live files get into the snapshot, without a consistent copy. [helper.ts](../../ops/cms.backend.hosting.backup/host/helper.ts) `dumpDatabases`; found reading it for `projects/sites.schwups.ch`. Idea: run it as the owner of the file.
- **`Node.urlSet()` stores an address another page holds already**: two pages then answer to one URL, the older wins. `module/cms/lib/Node.ts` `urlSet`; hit by `wp.import` (now checks itself), `projects/wp-compare`.
- **A redirect knows no language**: `page_redirect.redirect` is a page id, `render` sends it to `node.url()` in the default language. An old link to a translation (`index.php/fr/a-propos/`) lands on the German page. `module/cms/lib/render.ts:14`, hit by `wp.import` in `projects/wp-compare`.
- **`u2.assets()` leaves elements undefined with u2 2.0**: since beta.10 an element or attribute file only exports its class, but `assets` links it as a plain script. A page without `u2/auto.js` shows the fallback text instead of the icon. `module/u2/mod.ts` `assets`; hit in `projects/life-saver.ch` (`cms.layout.cd`, pinned to 1.8.53 since). Idea: from 2.0 load them through u2's `useEl`/`useAttr`.
- **`Node.cont()` / `Node.child()` legen beim gleichzeitigen Erstaufruf doppelt an**: [Node.ts](../../module/cms/lib/Node.ts#L741) sucht den Namen und erstellt ihn sonst. Zwei parallele `node.cont("main", …)` auf einer leeren Seite ergeben zwei Knoten `main` (nachgestellt mit SQLite). Es gibt keinen Unique-Index auf `basis, name`, also auch keinen Fehler. Ein gemeinsames Promise könnte mit einer offenen Transaktion auf sich selbst warten.
- **Stylesheet order depends on timing**: nested nodes add their css while rendering in parallel, so the first render after a start can link the same files in another order than later ones; with equal specificity another rule wins. `module/cms/lib/Node.ts` `html`, seen on two pages of z3280-murten.ch (Deno and Bun alike).
- **Remember-Me greift nicht für passwort-/usernamelose Accounts**: [login.ts#L43-L44](../../module/core/lib/auth/login.ts#L43-L44), [L65](../../module/core/lib/auth/login.ts#L65), [L155-L157](../../module/core/lib/auth/login.ts#L155-L157).
- **Fehlerberichte: `unsupported_ua` wird nie gesetzt** (#280): `m_error_report.unsupported_ua` bleibt immer 0 („oldies"-Balken in [cms.backend.superuser.error_report/plugin.ts#L162](../../module/cms.backend.superuser.error_report/plugin.ts#L162)); in `addReport()` ([error_report/plugin.ts#L136](../../module/error_report/plugin.ts#L136)) gegen browserCheck-Mindestversionen prüfen oder Anzeige streichen.
- **Kleine UI-/i18n-Mängel** (Bedienbarkeit: [a11y.md](a11y.md)): `externMediaDialog` ([rte.js#L169-L205](../../module/cms.frontend/pub/inline/rte.js#L169-L205)) wird an `document.body` statt `cms.panelRoot` angehängt (verliert CMS-Styles; beim Umhängen muss die Markierung `.cmsExtMediaHighlight` im Dokument bleiben, sie trifft Elemente der Seite); `cms.image_editor` ([imageEditor.js#L191-L237](../../module/cms.image_editor/pub/imageEditor.js#L191-L237)) hat hartcodierte deutsche Texte statt `t`.
- **`wp.shop_extras`: Storno entzieht auch von Hand vergebene Gruppen**: [plugin.ts#L31-L46](../../wp/wp.shop_extras/plugin.ts#L31-L46) entfernt `usr_grp`, sofern keine andere bezahlte Bestellung die Gruppe gibt; woher eine Mitgliedschaft stammt, hält die Tabelle nicht fest.
- **Dateien sortieren „Name umgekehrt“ dreht die Buchstaben, nicht die Reihenfolge**: [api-exports.ts#L236](../../module/cms/api-exports.ts#L236) sortiert nach dem rückwärts gelesenen Namen, also praktisch nach Dateiendung.
- **`cms.node` `PATCH`: `onlineStart`/`onlineEnd` nehmen jeden Text an**: [api.ts#L118](../../module/cms/api.ts#L118) gibt alles ohne „T“ ungeprüft an die Datenbank, ein unlesbares Datum mit „T“ wird `NaN`.
- **Request-Log: „Table optimized“ für die ganze Datenbank**: auf SQLite führt [plugin.ts#L213](../../module/cms.backend.superuser.requests.log/plugin.ts#L213) `VACUUM` über die gesamte Datenbank aus, die Meldung nennt nur die Tabelle.
- **`wp.taxonomy`: Archiv paginiert vor `isReadable()` & Tag-Cloud zählt private Seiten**: [plugin.ts#L59-L61](../../wp/cms.cont.wp.taxonomy/plugin.ts#L59-L61), [L95-L115](../../wp/cms.cont.wp.taxonomy/plugin.ts#L95-L115).
- **`fin.payment.saferpay`: `fetch()` ohne Timeout**: [api.ts#L41-L54](../../fin/fin.payment.saferpay/lib/api.ts#L41-L54) setzt kein `AbortSignal.timeout(...)`, anders als alle anderen Payment-Provider. Vorher klären, was bei einem Abbruch mitten im `Capture` gilt: Die Zahlung kann dann bei Saferpay schon gebucht sein.
- **`cms.shop.rent`: `timeSelector()` matcht leer/ungültig auf jeden Zeitpunkt**: [selector.js#L18-L20](../../shop/cms.shop.rent/pub/selector.js#L18-L20) — bei leerem/fehlerhaftem Selektor liefert `[].every(...)` immer `true`.
- **`cms.layout.studio.1`: `fileURLToPath(shipped)` wirft unter JSR (`https:`)**: [plugin.ts#L98](../../module/cms.layout.studio.1/plugin.ts#L98) beim Öffnen von `template.html` (anders als `houdini`/`standard.2`).
- **MySQL `MATCH ... AGAINST (... IN BOOLEAN MODE)` ohne Escaping**: [superuser.dbfiles/plugin.ts#L97](../../module/cms.backend.superuser.dbfiles/plugin.ts#L97), [requests.log/plugin.ts#L115](../../module/cms.backend.superuser.requests.log/plugin.ts#L115), [cms/api-exports.ts#L288](../../module/cms/api-exports.ts#L288) — Operatoren (`+`, `-`, `*`, `(`, `)`, `"`, `~`, `<`, `>`, `@`) brechen die Query.
- **`audioDecode`: liefert JPEG-Cover-Art als `image/png` aus**: [ffmpeg.ts#L9-L18](../../module/core/lib/transform/ffmpeg.ts#L9-L18), [audioDecode.ts#L28-L31](../../module/core/lib/transform/transformers/audioDecode.ts#L28-L31) — `-vcodec copy` kopiert den eingebetteten JPEG-Bitstream unverändert in `audio-cover.png`. Mit ImageMagick ohne Wirkung, weil danach neu kodiert wird (geprüft mit `fmt: png`); offen nur ohne ImageMagick.
- **`magick.ts`: `identify()` ignoriert Exit-Code & `limited()`, fehlender `checkMagick()`-Guard & doppelter Cold-Start-Probe**: [magick.ts#L17-L43](../../module/core/lib/transform/magick.ts#L17-L43), [L83-L106](../../module/core/lib/transform/magick.ts#L83-L106), [imageResize.ts#L28-L33](../../module/core/lib/transform/transformers/imageResize.ts#L28-L33), [imageEncode.ts#L59](../../module/core/lib/transform/transformers/imageEncode.ts#L59).
- **Suche nach Bedeutung scheitert auf jeder Site ohne Jina-Schlüssel**: [ai.embed](../../module/ai.embed/plugin.ts#L49) legt bei der Installation eine Sammlung für `jina-embeddings-v5-omni-small` an. Der Rückgriff auf die Wortsuche in [agents()](../../module/ai.agent/lib/search.ts#L49-L52) und [pages()](../../module/ai.web/mod.ts#L120-L123) prüft nur, ob es eine Sammlung gibt, nicht ob ihr Modell erreichbar ist. `GET /api/ai.agent/agents?search=`, `/api/ai.web/pages?search=` und `/api/cms.embed/search?search=` antworten dann mit 500, `cms.cont.search.embed` zeigt Besuchern einen Modulfehler. Nachgestellt auf einer frischen Site.
- **Fin-API meldet falsche Eingaben als Serverfehler**: `fin.accounting/close` und `/reopen`, `fin.bank/line/:line/assign`, `fin.hosting/domains`, `fin.payment.credit` und `fin.bank.camt` werfen für ein falsches Datum, eine fehlende Zeile, eine ungültige Währung usw. ein gewöhnliches `Error`. Der Aufrufer sieht nur „Internal Server Error“, der Grund steht nur im Fehlerbericht. `wp.acf/groups` ebenso bei ungültigem JSON. Auch die Abfragen `fin.accounting/accounts`, `/entries` und `fin.accounting.ch/vat` prüfen `from`/`to` nicht: Auf Postgres endet ein ungültiges Datum im Serverfehler, SQLite und MariaDB liefern still nichts. Dafür gibt es `NotFoundError`, `ConflictError` und `ValidationError`, wie [fin.invoice](../../fin/fin.invoice/mod.ts#L198) sie zum Teil nutzt.
- **Nach einer Transaktion kann ein alter Stand im Cache bleiben**: Liest jemand von ausserhalb, während eine Transaktion offen ist, bekommt er den letzten Commit, und Zeilen ([DbRow.$receive()](../../module/core/lib/db/DbRow.ts#L101)) und Texte ([DbTextLang.get()](../../module/core/lib/DbTextManager.ts#L95)) behalten ihn auch nach dem Commit. Knoten und Adressen leeren ihre Caches dann nochmals (`Node.#clear`). Betrifft Postgres/MariaDB, SQLite nur bei Transaktionen über 2 s ([READ_WAIT_MS](../../module/core/lib/db/SqliteDriver.ts#L29)). Am Code gelesen, nicht nachgestellt. Ebenfalls offen auf SQLite: Liest ein Besucher eine Einstellung zum ersten Mal, legt [SettingItem.reader](../../module/core/lib/SettingItem.ts#L17) sie an; dieses Schreiben wartet weiterhin, und eine Transaktion, die darauf wartet, blockiert bis zu 30 s.
- **DB-Manager: Ansicht „Diff“ geht nur auf MySQL/MariaDB**: [diff.ts#L54](../../module/cms.backend.superuser.db/view/diff.ts#L54) nutzt [schemaFromDb](../../module/core/deps.ts#L19) aus item.js in der MySQL-Fassung; auf SQLite steht statt der Ansicht ein Fehler (`near "SHOW"`). item.js hat `from-db.js` auch für SQLite und Postgres.
- **Eine einzige nicht abgefangene Promise-Ablehnung beendet den ganzen Server**: `@nuxodin/reporter` meldet sie und ruft dann `process.exit(1)`; danach ist die Site bis zum Neustart weg. Es reicht ein Baustein, der ein Promise ins Template setzt und im selben Template danach synchron wirft: das erste Promise wartet niemand mehr ab. Aufgefallen mit einer kaputten Währung in [orderTable()](../../shop/cms.shop/lib/view.ts#L32). Nur der [Sites-Pool](../../ops/sites/lib/Pool.ts#L515) protokolliert und läuft weiter. Vorschlag: das Verhalten für Ablehnungen überall gleich, protokollieren statt beenden.
- **`oauth_server`: 2FA-User landen auf `/authorize` in einer Sackgasse**: [view.ts#L10-L28](../../module/oauth_server/lib/view.ts#L10-L28) — bei `loginError === "pending"` fehlt jede Zweitfaktor-UI.
- **`locale.geoip`: `Table.country()` ordnet ungültige/nicht-gemappte IPv6-Strings als IPv4 ein**: [table.ts#L159](../../module/locale.geoip/lib/table.ts#L159) (`foo:1.2.3.4` oder `2001:db8::1.2.3.4` wird als IPv4 `1.2.3.4` nachgeschlagen).
- **Test `locale.geoip: loads in the background …` hängt von der Reihenfolge ab**: Die Tabellen gelten pro Prozess ([mod.ts#L18](../../module/locale.geoip/mod.ts#L18)). Läuft der [Panel-Test](../../module/cms.backend.config.locale.geoip/tests/panel.test.ts#L31) im selben Prozess vorher, ist `dbip` schon geladen und [geoip.test.ts#L50](../../module/locale.geoip/tests/geoip.test.ts#L50) scheitert mit `AU` statt `undefined`. Einzeln läuft er immer durch.
- **`cms.cont.table`: Texte einer entfernten letzten Zeile/Spalte bleiben gespeichert** und erscheinen wieder, sobald am Ende eine dazukommt. Wer die einzige Zeile entfernt, sieht danach zwei: 0 gilt als „nicht gesetzt“. [nodeApi.ts#L24-L41](../../module/cms.cont.table/nodeApi.ts#L24-L41) (in v9 gleich).
- **Link „Zum Backend“/„Zur Website“ führt manchmal zur Startseite statt zur letzten Seite**: [cms.frontend/plugin.ts#L260](../../module/cms.frontend/plugin.ts#L260) liest `settings.cms[otherKey]()` synchron. Ist die Einstellung noch nicht geladen, ist sie leer.
- **Test `auth.api_keys: parallel first requests …` ist unter Last instabil**: [device.test.ts#L31](../../module/auth.api_keys/tests/device.test.ts#L31) schlägt im ganzen Lauf oft fehl, allein meist nicht. Im Log steht dabei `UNIQUE constraint failed: sess.token`.
- **`cms.text`: `translateText()` übersetzt mit „auto“ aus der letzten Sprache mit Text**, nicht aus der ersten oder der Standardsprache. [api.ts#L107-L115](../../module/cms.text/api.ts#L107-L115) (ohne `break`, wie in v9).
- **Fest englische Texte trotz vorhandenem `t`**: Oberfläche des [Video-Editors](../../module/cms.video_editor/pub/editor.mjs#L401) und von `cms.versions` ([viewer.mjs](../../module/cms.versions/pub/viewer.mjs)), ausserdem [translate.export](../../module/cms.backend.config.translate.export/pub/main.js#L9), [Panel-Dashboard](../../module/cms.backend/lib/dashboard.ts#L22), [Browserprüfung](../../module/cms.frontend/pub/js/browserCheck.js#L38), [Pexels](../../module/cms.filebrowser.pexels/pub/init.mjs#L20), [fileEditor](../../module/fileEditor/view/codemirror.ts#L63), [hosting](../../ops/cms.backend.hosting/pub/main.js#L44) und [hosting.backup](../../ops/cms.backend.hosting.backup/pub/main.js#L89). Die ganze Oberfläche ist englisch in `superuser.db.cleanup`, `superuser.db.merge` und `domain_monitor`, deutsch in `cms.cont.jassen`.
- **Texte, die in keiner Sprachdatei stehen**: u.a. „Unknown module“, „No access to this module“ ([cms.backend.cms.module](../../module/cms.backend.cms.module/plugin.ts)), „Your verification code“ ([messaging.email](../../module/messaging.email)), „Comment published.“, „Comment submitted and awaiting moderation.“ ([wp.comments](../../wp/cms.cont.wp.comments/plugin.ts)), „Save Changes“ ([wp_acf](../../wp/cms.backend.cms.wp_acf)).
- **`wp.consent` schaltet nie etwas frei**: [consent.js#L32-L43](../../wp/wp.consent/pub/consent.js#L32-L43) wartet auf `u2-cookiebanner-accept`/`-decline`, u2 sendet aber `u2-cookiebanner-consent` am `window` (`detail.consent` je Kategorie, auch beim nächsten Seitenaufruf) und merkt sich die Wahl im Cookie, nicht im `localStorage`. Blockierte Skripte bleiben also auch nach der Zustimmung aus, „Einstellungen öffnen“ wirkt nicht, und eine neue `version` fragt nicht neu. Text und Datenschutz-Link erwartet u2 als Attribute (`message`, `policy-link`), der [Inhalt](../../wp/wp.consent/plugin.ts#L38) wird überschrieben. Zu klären: wie die Kategorien (`external`) auf die von u2 abgebildet werden.
- **Rekursionssperre gilt für die ganze Anfrage statt für die Verschachtelung**: [Node.html()](../../module/cms/lib/Node.ts#L182-L195) merkt sich laufende Knoten in `cmsCtx(ctx).renderPath`. Steht derselbe Knoten zweimal auf einer Seite (z.B. über `wp.reusable`) und beginnt der zweite, während der erste noch rendert, fehlt er. Nur weil zwischen Prüfung und Eintrag ein `await` liegt, kommen gleichzeitig gestartete durch. Sauber wäre der Pfad der umgebenden Knoten (`AsyncLocalStorage`, wie [wp.reusable](../../wp/cms.cont.wp.reusable/plugin.ts#L15)).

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
| 299. Nicht abgewartete Session-Writes (samt CSRF-Token) fehlen dem nächsten Request | *** | ** | 12 | +25 |
| 304. `fin`: Währungs-Check, MWST & Races | **** | *** | 12 | +60 |
| 305. `shop`: Stock/Rent-Lücken, Währung & Storno | **** | *** | 12 | +80 |
| 309. `DbFile`: veralteter Cache nach `extractText()` | *** | ** | 12 | +20 |
| 310. `SettingItem`: Skalar-Overwrite lässt verwaiste Kinder stehen | *** | ** | 12 | +15 |
| 313. PHP-Migration: MySQL-only `ALTER TABLE MODIFY COLUMN` | *** | ** | 12 | +30 |
| 326. `shop`: Mengenrabatt-Vorschau & Versandfrei-Grenze | *** | ** | 12 | +25 |
| 331. `patch`-Migration: `required` ohne Default bricht Postgres-Boot dauerhaft | **** | *** | 12 | +15 |
| 333. `fin.payment.create()`: TOCTOU erzeugt zwei QR-Rechnungen pro Doppelklick | **** | *** | 12 | +10 |
| 342. `sandbox`: Handle-Leak bei Init-Fehler | * | ** | 4 | +5 |
| 258. App-Lifecycle bei Re-Init und Shutdown unvollständig | *** | *** | 9 | +100 |
| 315. `CMS`: `clearCache()`/`clearUrlCache()` ignorieren `scopeCache` | *** | *** | 9 | +30 |
| 316. `ai`: Sleep-Race & Nicht-JSON-Tool-Result | *** | *** | 9 | +50 |
| 318. Timer-, Datei- und Stream-Leaks (`ai`, `fetch`-Bodies) | *** | *** | 9 | +35 |
| 325. `fin.accounting.export`: GuV-Salden | *** | *** | 9 | +20 |
| 327. `ai`: `turn.ts` Cancel-Queue, `notes.ts` & `discover` Chunk-Limit | *** | *** | 9 | +30 |
| 334. `#freeze()`: Extra-Inserts ohne Transaktion → doppelte Zustellkosten | *** | *** | 9 | +10 |
| 336. `allocate()` ohne Transaktion — halbe Zuordnungen als Dauerzustand | *** | *** | 9 | +5 |
| 343. Weitere Korrektheits-Bugs in Core, CMS & Modulen (Gemini-Durchgang) | *** | *** | 9 | +80 |
| 187. `initLog`-Dedup ist nicht race-frei | **** | **** | 8 | +120 |
| 286. Was `find_tools` findet, zählt nicht als `known` | ** | ** | 8 | +10 |
| 291. Newsletter-Platzhalter sperrt das OAuth-Login derselben Adresse | ** | ** | 8 | +5 |
| 323. `stripe`: `sync()` ohne `external_id`-Guard | ** | ** | 8 | +35 |
| 290. CMS-Suche schneidet vor dem Rechte-Filter ab | ** | *** | 6 | +20 |
| 321. Kleinere Einzel-Bugs in Core, Backend, IoT & Ops | ** | *** | 6 | +60 |
| 328. Weitere Nebenfunde in Core, CMS, IoT, Meta & Legacy | ** | *** | 6 | +80 |
| 345. `wp`-Module: Redirects/Media/Shop/Workflow/SEO | ** | *** | 6 | +60 |

### 330. `DbTable.ensure()` TOCTOU: parallele Erst-Writes werfen statt upzudaten

`ensure()` ist `SELECT 1 … ? update() : insert()` ([DbTable.ts#L189-L194](../../module/core/lib/db/DbTable.ts#L189-L194)). Zwei parallele Erst-Writes (z. B. `text_lang`, Session/Setting-Key) sehen beide „nicht da", beide INSERTen, der zweite fliegt auf allen 3 Dialekten mit rohem Constraint-Fehler. Vorschlag: dialektfähiger Upsert oder Duplicate-Key-Catch → `update(values)`.

### 292. Row-Cache sieht Writes per rohem SQL nicht

Die Identity-Map hält geladene Zeilen ohne Ablauf (`rowTtl = 0`, [DbTable.ts](../../module/core/lib/db/DbTable.ts#L269)) und wird nur über die `table:*-after`-Events invalidiert ([Db.ts](../../module/core/lib/db/Db.ts#L39)), also nur bei Writes über `DbTable`. Rund 120 Stellen schreiben per `db.exec` mit `UPDATE`/`DELETE`, z.B. `UPDATE usr SET iban` ([nodeApi.ts](../../fin/cms.backend.fin.invoice.inbox/nodeApi.ts#L60)) oder `UPDATE client SET usr_id = 0` ([plugin.ts](../../module/cms.cont.password_reset/plugin.ts#L21)). Eine noch referenzierte Zeile liefert danach den alten Wert; ob sie noch referenziert ist, entscheidet der GC (WeakRef). Nicht reproduzierbar.

Vorschlag: `db.exec` invalidiert die betroffene Tabelle als Ganzes (Tabellenname aus `sql.id()` im Fragment oder explizit). Vorher messen, ob `invalidateAll` pro Tabelle billig genug ist.

### 299. Nicht abgewartete Session-Writes (samt CSRF-Token) fehlen dem nächsten Request

Dank `SessionManager.#cache` ([SessionManager.ts#L62,L82-L86](../../module/core/lib/SessionManager.ts#L62)) teilen sich Requests mit bereits gecachtem Token jetzt dieselbe `Session`-Instanz. Offen bleibt das Fenster direkt nach `#create()` ([L135-L142](../../module/core/lib/SessionManager.ts#L135-L142)) und `regenerateId()` ([L103-L115](../../module/core/lib/SessionManager.ts#L103-L115)) (dort wird bewusst nicht vorab gecacht) sowie nach Cache-Eviction (>1000) oder Neustart, weil ein Write auf `ctx.sess.data` erst nach `setTimeout(0)` in der DB landet. Schlimmster Fall ist das CSRF-Token: [Ctx.ts#L76-L80](../../module/core/lib/ctx/Ctx.ts#L76-L80) erzeugt es erst beim Lesen in `sess.data`; geht es verloren, folgen 403er.

Vorschlag: das CSRF-Token direkt ins INSERT von `#create()`/`regenerateId()` legen. Für den Rest am Ende des Requests auf einen laufenden Session-Write warten — kostet nur Requests, die wirklich schreiben. item.js bietet dafür keine öffentliche API („warte auf den laufenden Write“), es bräuchte eine kleine neue. Vorher entscheiden.

### 304. `fin`: Währungs-Check, MWST & Races

- **Währung:** [fin.invoice/mod.ts#L458-L492](../../fin/fin.invoice/mod.ts#L458-L492) (`allocate()`/Bank-Match) und [cms.shop/plugin.ts#L86-L93](../../shop/cms.shop/plugin.ts#L86-L93) prüfen die Währung nicht.
- **MWST:** [fin.accounting.ch/mod.ts#L65-L72](../../fin/fin.accounting.ch/mod.ts#L65-L72) zählt unversteuerte `vatInput`-Ausgleiche in die Vorsteuer.
- **TOCTOU:** [fin.bank/mod.ts#L71-L89](../../fin/fin.bank/mod.ts#L71-L89) (doppelte Zahlung) & [fin.payment/mod.ts#L176-L189](../../fin/fin.payment/mod.ts#L176-L189) (doppelter Refund); Muster dagegen: [ideas.md](ideas.md) #30.
  Ebenso [fin.payment.credit/mod.ts#L25-L30](../../fin/fin.payment.credit/mod.ts#L25-L30): vier gleichzeitige Abzüge von 600 bei 1000 Guthaben gelingen alle, der Stand ist danach −1400 (nachgestellt auf Postgres 16 und MariaDB 13; SQLite reiht Transaktionen ein). Die Summe wird gelesen, ohne etwas zu sperren. Und [fin.invoice/lib/number.ts#L8-L9](../../fin/fin.invoice/lib/number.ts#L8-L9): Werden die beiden ersten Rechnungen eines Jahres gleichzeitig ausgestellt, scheitert eine am doppelten Zähler; ein zweiter Versuch gelingt. MariaDB (`innodb_snapshot_isolation`, seit 11.6.2 eingeschaltet) lehnt gleichzeitiges Ausstellen auch sonst mit „Record has changed since last read“ ab. Die Nummern bleiben lückenlos, aber niemand wiederholt den Versuch.
- **Sonstiges:** [fin.accounting/mod.ts#L172-L192](../../fin/fin.accounting/mod.ts#L172-L192) (`reopen()`/`businessYear()`).

### 305. `shop`: Stock/Rent-Lücken, Währung & Storno

- **Stock & Storno:** [cms.shop.stock/plugin.ts#L33-L56](../../shop/cms.shop.stock/plugin.ts#L33-L56) (Oversell-Race).
- **Miete & Gutscheine:** [cms.shop.rent/plugin.ts#L60-L61](../../shop/cms.shop.rent/plugin.ts#L60-L61) (ohne `data.rent` entfällt die Verfügbarkeitsprüfung), [cms.cont.shop.rent/plugin.ts#L23-L24](../../shop/cms.cont.shop.rent/plugin.ts#L23-L24) (DST-Verschiebung); [cms.shop.coupon/plugin.ts#L38-L45](../../shop/cms.shop.coupon/plugin.ts#L38-L45), [L65-L68](../../shop/cms.shop.coupon/plugin.ts#L65-L68) (negativer Total/`-0`, Fixwährungspreise), Double-Spend: [security.md](security.md) #332.
- **Währungen:** [cms.shop/lib/rows.ts#L369-L371](../../shop/cms.shop/lib/rows.ts#L369-L371) (Deaktivierung verfälscht Altbestellungen); [cms.backend.shop.settings/plugin.ts#L44-L48](../../shop/cms.backend.shop.settings/plugin.ts#L44-L48) (0 oder mehrere Hauptwährungen).

### 309. `DbFile`: veralteter Cache nach `extractText()`

[DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L232-L244), [L307](../../module/core/lib/DbFileManager.ts#L307): `extractText()` schreibt den Text auch in andere Zeilen derselben Datei, deren gecachte Objekte ihn nicht sehen.

### 310. `SettingItem`: Skalar-Overwrite lässt verwaiste Kinder stehen

[SettingItem.ts#L18-L34](../../module/core/lib/SettingItem.ts#L18-L34): Überschreiben eines Zweigs mit einem Skalar löscht bestehende Kind-Zeilen nicht, die den neuen Wert danach verdecken.

### 313. PHP-Migration: MySQL-only `ALTER TABLE MODIFY COLUMN`

[migrate_from_php/plugin.ts](../../meta/migrate_from_php/plugin.ts#L149-L154)

### 326. `shop`: Mengenrabatt-Vorschau & Versandfrei-Grenze

- [cms.shop.price.discount/plugin.ts#L29-L45](../../shop/cms.shop.price.discount/plugin.ts#L29-L45): Mengenrabatt-Vorschau ignoriert angefragte Menge bei vollem Warenkorb.
- [cms.backend.shop.shipping/plugin.ts#L23-L42](../../shop/cms.backend.shop.shipping/plugin.ts#L23-L42) & [cms.shop.shipping.weight/plugin.ts#L24-L25](../../shop/cms.shop.shipping.weight/plugin.ts#L24-L25): Versandfrei-Grenze nutzt falsche Währungs-Dezimalstellen beim Insert und vergleicht Landeswährung direkt mit `order.goods()` (Bestellwährung).

### 331. `patch`-Migration: `required` ohne Default bricht Postgres-Boot dauerhaft

Qino migriert Module immer mit `migrate(patch: true)` ([ModuleManager.ts#L380](../../module/core/lib/ModuleManager.ts#L380)). In `item.js` wird im `ALTER`-Pfad `required` zu `NOT NULL` ohne Default-Synthese ([pg/to-db.js#L154](../../../../nuxodin/item.js/tools/schema/db/pg/to-db.js#L154)). Ein neues `required`-Feld ohne `default` auf einer nicht-leeren Postgres-Tabelle bricht jeden weiteren Boot. Vorschlag (in `item.js`): `ADD COLUMN … NOT NULL DEFAULT <neutral>` + `DROP DEFAULT`, oder `required` nur applikativ erzwingen.

### 333. `fin.payment.create()`: TOCTOU erzeugt zwei QR-Rechnungen pro Doppelklick

`waiting`-SELECT und INSERT sind zwei Statements ([fin.payment/mod.ts#L105-L115](../../fin/fin.payment/mod.ts#L105-L115)). Zwei gleichzeitige Zahlstarts erzeugen zwei `pending`-Zahlungen mit gleicher Referenz. Vorschlag: Partial-Unique-Index über `ref+provider+method` (Schemaänderung → Rückfrage) oder Transaktion mit `ON CONFLICT`.

### 342. `sandbox`: Handle-Leak bei Init-Fehler

[sandbox/lib/quickjs.ts](../../module/sandbox/lib/quickjs.ts#L122): scheitert der Start mittendrin, werden Runtime und Handles nicht freigegeben.

### 258. App-Lifecycle bei Re-Init und Shutdown unvollständig

- `App.init()` hat keinen Schutz gegen Mehrfachaufruf ([App.ts](../../module/core/lib/App.ts#L113)). (Der ModuleManager überspringt gelinkte Module und bricht bei Fehlern das Signal ab — erledigt.)
- Fehler beim Laden der Locales werden nur geloggt und verhindern den Link nicht ([ModuleManager.ts](../../module/core/lib/ModuleManager.ts#L397)).
- `Symbol.asyncDispose` schliesst nur die Datenbank ([App.ts](../../module/core/lib/App.ts#L120)). Es fehlt ein Shutdown für Modul-Signale, Timer und Hintergrund-Writes (`Session.touch()`, `initLog`, Sprach-Write: [SessionManager.ts](../../module/core/lib/SessionManager.ts#L50), [init.ts](../../module/core/lib/ctx/init.ts#L57), [LangManager.ts](../../module/core/lib/LangManager.ts#L141)). Fire-and-forget bleibt, aber beim Shutdown/Test-Ende braucht es ein Warten auf offene Writes (früher Issue 189). Im Betrieb trifft es den Webbaukasten: Legt der [Pool](../../ops/sites/lib/Pool.ts#L261) eine eben noch besuchte Site schlafen (mehr als `awake` Sites, Sperren, Packen), gehen Session-Writes der letzten 50 ms verloren. Auch [error_report](../../module/error_report/plugin.ts#L147) behält die geschlossene App und meldet Konsolenfehler weiter an sie.

Vorschlag: Lifecycle und Fehlerverhalten für Locales festlegen; beim Shutdown Module abbrechen und Hintergrundarbeit vor dem DB-Close abschliessen.

### 315. `CMS`: `clearCache()`/`clearUrlCache()` ignorieren `scopeCache`

[CMS.ts#L53-L58](../../module/cms/lib/CMS.ts#L53-L58)

### 316. `ai`: Sleep-Race & Nicht-JSON-Tool-Result

- [ai.agent.sleep/lib/sleep.ts#L165-L167](../../module/ai.agent.sleep/lib/sleep.ts#L165-L167), [L179-L231](../../module/ai.agent.sleep/lib/sleep.ts#L179-L231) (Merge/Apply-Races, hängender `"merge"`-Status), [cms.backend.ai.agents/plugin.ts#L476](../../module/cms.backend.ai.agents/plugin.ts#L476) (`SyntaxError` bei Nicht-JSON-Tool-Result).

### 318. Timer-, Datei- und Stream-Leaks (`ai`, `fetch`-Bodies)

[ai/lib/request.ts#L187-L208](../../module/ai/lib/request.ts#L187-L208) (60s-Timer bei `body === null`/Fehler, `res.clone()`-Pufferung), [ai.web/readers/fetch.ts#L40-L49](../../module/ai.web/readers/fetch.ts#L40-L49) (2 permanente Cache-Dateien/Seite), [cms.backend.system/lib/instanceMarker.ts#L11-L22](../../module/cms.backend.system/lib/instanceMarker.ts#L11-L22) (Timer/Marker bei Startup-Abort), [ops/cms.backend.hosting.backup/host/helper.ts#L1002](../../ops/cms.backend.hosting.backup/host/helper.ts#L1002), [L1014](../../ops/cms.backend.hosting.backup/host/helper.ts#L1016), [L1017](../../ops/cms.backend.hosting.backup/host/helper.ts#L1019) (fehlende Timeouts/Body-Cancels & ungeclearter 30s-Timer), unverbrauchte `fetch()`-Response-Bodies (`res.body?.cancel()` fehlt): [fin.payment.bitcoin/lib/provider.ts#L28](../../fin/fin.payment.bitcoin/lib/provider.ts#L28), [cms.filebrowser.pexels/plugin.ts#L34-L35](../../module/cms.filebrowser.pexels/plugin.ts#L34-L35), [core/lib/fileStream.ts#L32-L34](../../module/core/lib/fileStream.ts#L32-L34), [seo/gsc.ts#L160-L172](../../module/seo/gsc.ts#L160-L172), [seo/bing.ts#L37-L38](../../module/seo/bing.ts#L37-L38), [dashboard.calendar/plugin.ts#L48](../../extras/cms.cont.dashboard.calendar/plugin.ts#L48), [dashboard.quotes/plugin.ts#L50](../../extras/cms.cont.dashboard.quotes/plugin.ts#L50), [dashboard.llm.limits/sources/{claude,codex,antigravity}.ts](../../extras/cms.cont.dashboard.llm.limits/sources/claude.ts#L24-L25).

### 325. `fin.accounting.export`: GuV-Salden

[cms.backend.fin.accounting.export/lib/export.ts#L49-L50](../../fin/cms.backend.fin.accounting.export/lib/export.ts#L49-L50): Der Accounting-Export leert geschlossene GuV-Salden.

### 327. `ai`: `turn.ts` Cancel-Queue, `notes.ts` & `discover` Chunk-Limit

[ai.agent/lib/turn.ts#L30-L89](../../module/ai.agent/lib/turn.ts#L30-L89) (Cancel gibt Session-Queue vor Cleanup-Writes frei), [ai.agent/lib/notes.ts#L46-L52](../../module/ai.agent/lib/notes.ts#L46-L52) (unbegrenztes Map-Wachstum in `told`), [ai.discover/lib/discover.ts#L101-L105](../../module/ai.discover/lib/discover.ts#L101-L105) (Chunk-Level-`limit: every.length` schneidet Multi-Chunk-Einträge ab).

### 334. `#freeze()`: Extra-Inserts ohne Transaktion → doppelte Zustellkosten

[cms.shop/lib/rows.ts#L538-L561](../../shop/cms.shop/lib/rows.ts#L538-L561): Extra-Zeilen werden sofort per `insert` geschrieben, der Bestellstatus erst im späteren `db.flush()`. Bei Absturz dazwischen fügt ein erneutes `place()` die Extras (z. B. Zustellkosten) doppelt ein. Vorschlag: in dieselbe Transaktion ziehen.

### 336. `allocate()` ohne Transaktion — halbe Zuordnungen als Dauerzustand

[fin.invoice/mod.ts#L458-L492](../../fin/fin.invoice/mod.ts#L458-L492): `DELETE FROM invoice_settlement`, Einfügungen und `settle()` inkl. `finalize()`-Netzwerkaufrufen laufen ohne `db.transaction`. Ein Fehler in der Mitte hinterlässt halbe Zuordnungen. Vorschlag: DB-Teil in `db.transaction`, Netzwerk danach.

### 343. Weitere Korrektheits-Bugs in Core, CMS & Modulen (Gemini-Durchgang)

- **Core/CMS:** [cms.text/api.ts#L111-L119](../../module/cms.text/api.ts#L111-L119) (`sourceLang === "auto"` wählt letzte statt erste Sprache; der Test hält das so fest), [cms.templateParser/render.ts#L95](../../module/cms.templateParser/render.ts#L95) (`{{...}}` in Seitentiteln), [db.merge/lib/merge.ts#L14-L16](../../module/cms.backend.superuser.db.merge/lib/merge.ts#L14-L16) (`keyOf` wirft bei unbekannter Tabelle), [cms.cont.dbtable/lib/query.ts#L54-L60](../../module/cms.cont.dbtable/lib/query.ts#L54-L60) (`boolean` auf Postgres → `"text"`).
- **Module/Kontexte:** [sandbox.flow/mod.ts#L57-L65](../../module/sandbox.flow/mod.ts#L57-L65) (synchrones `view(e)` bricht Emittenten bei Zyklus/`BigInt`, `hosts(app)` ohne `Object.hasOwn`), [cms.versions/plugin.ts#L135](../../module/cms.versions/plugin.ts#L135) & [cms.cont.booking/nodeApi.ts#L16-L17](../../module/cms.cont.booking/nodeApi.ts#L16-L17) (ungefangene 500er bei ungültigem Float/Temporal), [cms.cont.form.fields/plugin.ts#L83](../../module/cms.cont.form.fields/plugin.ts#L83) (`NaN` → `null`), [migrate_from_php/migrateL1.ts#L132-L134](../../meta/migrate_from_php/migrateL1.ts#L132-L134) (`usr`-Renames auf allen Tabellen), [ai.chatgpt/lib/account.ts#L119-L121](../../module/ai.chatgpt/lib/account.ts#L119-L121) (`claims()` ohne `try/catch`), [cms.cont.jassen/hub.ts#L805](../../extras/cms.cont.jassen/hub.ts#L805) (`NaN` `tableIndex`, unbegrenzte `#tables`), [cms.image_editor/plugin.ts#L78-L89](../../module/cms.image_editor/plugin.ts#L78-L89) & [cms.video_editor/plugin.ts#L104-L115](../../module/cms.video_editor/plugin.ts#L104-L115) (MIME-Prüfung, `NaN`, sequenzielle Loops).

### 187. `initLog`-Dedup ist nicht race-frei

Die Log-Tabellen für URL und User-Agent werden per `SELECT` + `INSERT` ohne Unique-Constraint befüllt ([init.ts](../../module/core/lib/ctx/init.ts#L74), [dbschema.json](../../module/core/dbschema.json#L194), [dbschema.json](../../module/core/dbschema.json#L211)). Parallel entstehen dort weiterhin Duplikate (`log_ip` hat inzwischen `unique` + `.catch(find)` in [log_dict.test.ts](../../module/core/tests/log_dict.test.ts)).

Vorschlag: Unique-Index auf die Dedup-Spalten und ein dialektfähiges Upsert/Insert-Ignore mit `id`-Rückgabe.

### 286. Was `find_tools` findet, zählt nicht als `known`

Ein Tool, das der Agent mit `find_tools` gefunden hat ([tools.ts](../../module/ai.agent/lib/tools.ts#L42)), steht danach in seinem Kontext, zählt aber nicht als `known` ([context.ts](../../module/ai.agent/lib/context.ts#L49)). Recall schlägt es deshalb nochmals vor, und im Backend fehlt es unter `known`. Dasselbe gilt für `aiDiscover_tools_get`, falls der Agent das hat; aufrufen kann er Gefundenes aber nur, wenn es eines seiner Tools ist (`call_tool`).

Vorschlag: Das Ergebnis von `find_tools` vermerkt die Treffer als `known`, wie die Notizen.

### 291. Newsletter-Platzhalter sperrt das OAuth-Login derselben Adresse

Ein Newsletter-Abo legt einen inaktiven User mit verifizierter E-Mail an ([plugin.ts](../../module/cms.cont.newsletter/plugin.ts#L41)). Meldet sich dieselbe Person später per OAuth an, findet `contactOwner` den Platzhalter ([plugin.ts](../../module/auth.oauth/plugin.ts#L94)), `login()` lehnt den inaktiven User ab: „oauth login denied" statt eines Kontos, auch mit `auto_create`. Der Passwort-Reset schickt aus demselben Grund keinen Link.

Zu entscheiden: darf ein Login über einen Provider einen Platzhalter ohne Passwort aktivieren? Gruppen sind allgemein (Newsletter ist eine), der Platzhalter ist also ein echter User.

### 323. `stripe`: `sync()` ohne `external_id`-Guard

[fin.payment.stripe/lib/provider.ts](../../fin/fin.payment.stripe/lib/provider.ts), [fin.payment.paypal/lib/provider.ts#L96](../../fin/fin.payment.paypal/lib/provider.ts#L96)

### 290. CMS-Suche schneidet vor dem Rechte-Filter ab

`cms.cont.search` holt Titel und Texte mit `LIMIT 100` bzw. `200` und filtert erst danach nach `searchable`, Leserecht und `startPage` ([plugin.ts](../../module/cms.cont.search/plugin.ts#L78)). Auf einer grossen Site findet eine Suche in einem Bereich (oder als User mit wenig Rechten) so womöglich nichts, obwohl es Treffer gibt.

Vorschlag: `searchable` und den Teilbaum von `startPage` schon im SQL einschränken; das Leserecht bleibt nachgelagert.

### 321. Kleinere Einzel-Bugs in Core, Backend, IoT & Ops

[Emitter.ts#L26-L29](../../module/core/lib/Emitter.ts#L26-L29) & [c1.js#L56](../../module/core/pub/js/c1.js#L56) (`off()` während Dispatch), [crypto.ts#L81-L86](../../module/core/lib/crypto.ts#L81-L86) (`grant.verify` legt `grantKey` bei Probe an), [system.api/plugin.ts#L27-L35](../../module/cms.backend.system.api/plugin.ts#L27-L35) (async `access()`), [cms.module/plugin.ts#L141](../../module/cms.backend.cms.module/plugin.ts#L141) (`r.username` statt `usr_id`), [hosting/host/helper.ts#L65-L66](../../ops/cms.backend.hosting/host/helper.ts#L65-L66) (`parseSs()`/`addresses()`).

### 328. Weitere Nebenfunde in Core, CMS, IoT, Meta & Legacy

[contacts.ts#L73-L83](../../module/core/lib/contacts.ts#L73-L83) (`addContact` TOCTOU), [SettingsEditor.mjs#L80-L109](../../module/core/pub/js/SettingsEditor.mjs#L80-L109) (`#load`-Race), [ddConts.js#L25-L38](../../module/cms.frontend/pub/inline/ddConts.js#L25-L38) (Drag-Drop), [cms.cont.table/nodeApi.ts#L29-L33](../../module/cms.cont.table/nodeApi.ts#L29-L33) & [widget.js#L42-L44](../../module/cms.cont.table/pub/widget.js#L42-L44) (Ghost-Daten/Race), [emailguard/plugin.ts#L54-L55](../../module/emailguard/plugin.ts#L54-L55) (ungerade `"`), [iot.virtual/plugin.ts#L12-L27](../../iot/iot.virtual/plugin.ts#L12-L27) (deaktivierte Provider), [iot.homeassistant/connection.ts#L344-L349](../../iot/iot.homeassistant/connection.ts#L344-L349) (Startup-Race), [cms.cont.redirect/plugin.ts#L93-L98](../../module/cms.cont.redirect/plugin.ts#L93-L98) (`u2-alert` ohne `u2.assets()`), [cms.backend.ai.agents/pub/main.css#L9-L22](../../module/cms.backend.ai.agents/pub/main.css#L9-L22) (`start`-Role nicht klappbar).

### Kleine Funde beim Durchgang vom 23.12.2026

- [cms.cont.trash](../../module/cms.cont.trash/plugin.ts#L11-L41): „Restore“, „Delete permanently“, „(no title)“ und die Tabellenköpfe laufen nicht durch `t`, der Rest schon.
- [seo/verify.ts](../../module/seo/verify.ts#L39): Die Vorlage für `security.txt` läuft fest am 31.12.2027 ab.
- [SEO Insights](../../module/cms.backend.cms.seo.insights/insights.ts#L253): `uniqueClients` summiert die Clients je Adresse, wer mehrere Seiten besucht, zählt mehrfach. Der Wert wird im Panel nicht angezeigt, die API gibt ihn aus.
- [cms.cont.search](../../module/cms.cont.search/plugin.ts#L131): Die Brotkrümel erkennen die Startseite an der festen ID 1.
- [cms.cont.lang.choose](../../module/cms.cont.lang.choose/plugin.ts#L54): Die Einstellung `hide_active` wirkt nur bei den Links, bei `type=select` bleibt die aktive Sprache in der Liste.
- [browserCheck.js](../../module/cms.frontend/pub/js/browserCheck.js#L18): Safari ist als `beta` markiert und wird immer übersprungen. Icon, Link und die Prüfung auf `Mac` wirken deshalb nie, auf dem Mac werden nur Chrome und Firefox vorgeschlagen.
- Datum und Zahl in fester Sprache statt der des Betrachters: [auth.webauthn](../../module/cms.backend.superuser.security.auth.webauthn/plugin.ts#L37) und [auth.api_keys](../../module/cms.backend.superuser.security.auth.api_keys/plugin.ts#L88) (`en`), [requests](../../module/cms.backend.superuser.requests/plugin.ts#L21) (`de-CH`). [iot.values](../../iot/cms.cont.iot.values/plugin.ts#L21) zeigt den Zeitpunkt als rohen ISO-Text. Sonst macht das `u2.el.time`.
- Rund 1100 `t`-Texte haben in keiner `locale/de.json` eine Übersetzung (statisch gezählt, einige Fehltreffer). Kundschaft sieht davon z. B. [auth.webauthn](../../module/auth.webauthn/pub/stepup.js#L9), [Login](../../module/cms.cont.login.password/plugin.ts#L42), [oauth_server](../../module/oauth_server/lib/view.ts#L15), [Telegram](../../module/messaging.telegram/lib/webhook.ts#L54), [wp.comments](../../wp/cms.cont.wp.comments/plugin.ts#L34). Am meisten fehlt im Backend: `ai`, `iot`, `ai.agents`, `hosting.backup`.

- Seiten mit `u2-alert`, Lightbox oder Kalender holen deren Icons im Browser direkt von jsdelivr, an `uncdn` vorbei: u2 setzt dort `--u2-ico-dir-material` ([ico.css](../../../../u2/el/ico/ico.css#L3)). Betrifft auch Besucher (`cms.cont.gallery.masonry`), und die CSP meldet es als `connect-src` (bisher nur Report-only). Ebenso highlight.js von `u2-code` in `cms.cont.wp.code` (`script-src`, `style-src`).
- [hosting.backup](../../ops/cms.backend.hosting.backup/host/helper.ts#L909): „Save & initialize“ schreibt Ziel und Passwort, bevor das Ziel geprüft ist. Schlägt die Prüfung fehl, läuft die tägliche Sicherung ab dann mit der falschen Einstellung.
- [hosting.backup](../../ops/cms.backend.hosting.backup/host/helper.ts#L793): Startet das Projekt nach dem Wiederherstellen nicht, verschluckt `restore` den Fehler und meldet Erfolg.
- [hosting.backup](../../ops/cms.backend.hosting.backup/pub/main.js#L144-L163): Die Aufbewahrung lässt sich nicht allein ändern. Das Formular schickt immer das ganze Ziel mit, und [configure](../../ops/cms.backend.hosting.backup/host/helper.ts#L870) verlangt dafür erneut OAuth-Token, FTP-Benutzer oder Repository-URL.

### 345. `wp`-Module: Redirects/Media/Shop/Workflow/SEO

- [cms.cont.wp.blog](../../wp/cms.cont.wp.blog/plugin.ts#L246): Die Lesezeit rechnet nur mit Titel und Kurzbeschreibung, zeigt also praktisch immer „1 min“. Dem [RSS-Kanal](../../wp/cms.cont.wp.blog/plugin.ts#L182) fehlt die vorgeschriebene `<description>`, und die [aktiven Filter](../../wp/cms.cont.wp.blog/plugin.ts#L266-L271) nennen Jahr und Monat nicht.
- [wp_redirects](../../wp/cms.backend.cms.wp_redirects/plugin.ts#L83): Das Übernehmen eines 404-Eintrags steht in beiden Modulen.
- [wp.redirects/plugin.ts#L109-L124](../../wp/wp.redirects/plugin.ts#L109-L124) (Hintergrund-404-Writes ausserhalb `db.unit()`), [cms.backend.cms.wp_media/plugin.ts#L54](../../wp/cms.backend.cms.wp_media/plugin.ts#L54) (`page_file` statt `dbFile.used()`), [wp.reactions#L43-L45](../../wp/cms.cont.wp.reactions/plugin.ts#L43-L45) (TOCTOU).
- Unübersetzte UI-Texte neben `t`: [cms.cont.wp.reviews/plugin.ts#L24,L61-L66](../../wp/cms.cont.wp.reviews/plugin.ts#L24), [cms.cont.wp.register/plugin.ts#L35-L42](../../wp/cms.cont.wp.register/plugin.ts#L35-L42), [cms.backend.cms.wp_media/plugin.ts#L161-L176](../../wp/cms.backend.cms.wp_media/plugin.ts#L161-L176), [cms.backend.system.wp_webhooks/plugin.ts#L38-L62](../../wp/cms.backend.system.wp_webhooks/plugin.ts#L38-L62), [cms.backend.cms.seo/pub/main.js#L251-L301](../../module/cms.backend.cms.seo/pub/main.js#L251-L301).
- Bei der Taxonomie `Käse` speichert [`ensureTerm`](../../wp/wp.taxonomy/mod.ts#L22) den Schlüssel `kase`. ACF bildet daraus [`k-se`](../../wp/wp.acf/pub/rules.mjs#L3). Dadurch bleibt die [Auswahl beim Laden](../../wp/wp.acf/fields.ts#L36-L38) trotz zugewiesenem Begriff leer. Die Normalisierung für benutzerdefinierte Taxonomien abgleichen und die Sonderregel für `post_tag` beibehalten.
- **Textspalten haben auf MySQL keinen Vorgabewert**: item.js lässt ihn dort absichtlich weg, `default` im `dbschema.json` wirkt also nur auf SQLite/Postgres; ist die Spalte zugleich `required`, scheitert ein `insert` ohne sie. Betroffen waren [wp.acf](../../wp/wp.acf/mod.ts#L58) und [wp.media](../../wp/wp.media/dbschema.json#L15) (behoben), die Tests laufen nur auf SQLite und zeigen so etwas nicht.
- **Pflichtfeld mit `null` scheitert auf Postgres beim zweiten Start**: `tools/schema/db/pg/to-db.js#L95` in `item.js` beachtet beim `ALTER` nur `required`, nicht den Typ `["number", "null"]` (beim `CREATE` tut es `to-field.js#L38`). Jeder Abgleich setzt die Spalte auf `NOT NULL` und bricht ab, sobald eine Zeile `null` enthält. Betroffen: `value`/`time` in [iot](../../iot/iot/dbschema.json) und `value` in [iot.record](../../iot/iot.record/dbschema.json). Lösung in item.js: Felder mit `null` im Typ in `tableData()` nicht als Pflicht zählen.
- **`ai.embed`: Verklemmung auf MariaDB beim gleichzeitigen Neuanlegen**: [mod.ts#L84](../../module/ai.embed/mod.ts#L84) löscht vor jedem `INSERT`, auch wenn zum Schlüssel noch nichts da ist. Das `DELETE` auf leere Schlüssel sperrt den Zwischenraum, zwei gleichzeitige `index()` blockieren sich, und eines bricht mit „Deadlock found“ ab; dieser Text bleibt ohne Vektor (nachgestellt mit den Tests von `ai.agent` auf MariaDB 13). Möglich: das `DELETE` weglassen, wenn `old` leer ist, und einen doppelten Schlüssel abfangen, oder die Transaktion einmal wiederholen.
- **`webapp` Head-Cache ist ein einzelner Eintrag ohne Sprache/Multi-Host**: [plugin.ts#L49-L58](../../module/webapp/plugin.ts#L49-L58) hält nur ein einzelnes `cached` (kein `Map` nach Host/Sprache); auf Multi-Host-Sites überschreibt jeder Hostwechsel den Cache, bei sprachabhängigem `webapp:manifest` kann `apple-mobile-web-app-title` kurz die falsche Sprache zeigen.
- **`browser`: `page.on("close")` löscht `one.idle`-Timer nicht**: [api.ts#L89](../../module/browser/api.ts#L89) hält die geschlossene `Page`-Closure bis zum 10-Minuten-Timeout im Speicher.
- **`ai.chatgpt`: fehlende `res.ok`-Prüfungen & `current!`**: [account.ts#L113,L128,L157](../../module/ai.chatgpt/lib/account.ts#L113) — `endpoint()`/`verify()` rufen `.json()` ohne `res.ok`-Check auf, `active()` wirft bei parallelem Disconnect während Refresh.
- **`cms.text`: History-Dialog crasht bei leerer Historie**: [init.mjs#L26](../../module/cms.text/pub/init.mjs#L26) — `lastElementChild` ist bei leerem `parts` `null`.
- **`cms.seo`: Share-Bild-Tausch aktualisiert die Vorschau nicht**: [init.mjs#L33](../../module/cms.seo/pub/init.mjs#L33) kehrt nach `cms.replaceFile(id, 'share')` ohne Reload zurück.
- **`cms.js`: erzeugt bei jedem `focus` eine neue `Combobox`**: [cms.js#L56-L62](../../module/cms/pub/js/cms.js#L56-L62).
- **`cms.backend.shop.orders`: ungeschützte `FROM invoice`-Abfrage**: [plugin.ts#L99](../../shop/cms.backend.shop.orders/plugin.ts#L99) wirft ohne verlinktes `fin.invoice`.
- **`cms.backend.fin.{payment,invoice}`: Erfolgsmeldung bei `ok: false`**: [payment/nodeApi.ts#L18](../../fin/cms.backend.fin.payment/nodeApi.ts#L18), [invoice/nodeApi.ts#L81,L99,L108](../../fin/cms.backend.fin.invoice/nodeApi.ts#L81).
- **`cms.cont.jassen`: `readyCallbacks`-Set leakt Closures pro `setState()`**: [table.js#L107](../../extras/cms.cont.jassen/pub/table.js#L107), [cards.js#L126](../../extras/cms.cont.jassen/pub/cards.js#L126) — wird bei `destroy()` nie entfernt.
- **`cms.cont.my.tasks`: `box.setHTML()` ohne Fallback**: [my.tasks/pub/main.js#L114](../../task/cms.cont.my.tasks/pub/main.js#L114), [tasks.focus/pub/main.js#L31](../../task/cms.cont.my.tasks.focus/pub/main.js#L31) wirft in Browsern ohne Sanitizer API.
- **`cms.backend.sites`: fester `/api/...`-Pfad ignoriert `appUrl`**: [render.ts#L22](../../ops/cms.backend.sites/render.ts#L22).
- **`wp`-Kleinigkeiten**: [cms.cont.wp.blog/plugin.ts#L277](../../wp/cms.cont.wp.blog/plugin.ts#L277) (GET-Filter verliert `?cmspid=`), [cms.cont.wp.menu/plugin.ts#L154](../../wp/cms.cont.wp.menu/plugin.ts#L154) & [cms.cont.wp.reusable/plugin.ts#L71,L77](../../wp/cms.cont.wp.reusable/plugin.ts#L71) (unawaited Settings-Writes), [wp.media/mod.ts#L6-L9](../../wp/wp.media/mod.ts#L6-L9) (leeres `sql.join` ohne Child-FKs), [cms.cont.wp.acf/plugin.ts#L172](../../wp/cms.cont.wp.acf/plugin.ts#L172) (kein einzelnes Root-Element bei `!groups.length`).
- **fal wartet ohne Ende**: [fal.ts#L62](../../module/ai/lib/fal.ts#L62) fragt die Warteschlange jede Sekunde, bis sie fertig meldet. Das Zeitlimit des Anbieters gilt pro Abfrage: Bleibt ein Auftrag auf `IN_QUEUE`, endet der Aufruf nur, wenn der Aufrufer ein `signal` mitgibt.
- **`c1/form.mjs` & `cms.image_editor`: Datei-Dialog leakt `<input type=file>` bei Abbruch**: [form.mjs#L48-L56](../../module/core/pub/js/c1/form.mjs#L48-L56) (registriert `change` erst 99 ms nach `click()`), [imageEditor.js#L19-L25](../../module/cms.image_editor/pub/imageEditor.js#L19-L25) — kein `cancel`-Cleanup, Promise hängt.
- **`cms.video_editor`: Range-Slider lassen `ProjectModel` im Batch-Modus hängen**: [inspector.mjs#L302-L303](../../module/cms.video_editor/pub/inspector.mjs#L302-L303), [timeline.mjs#L171-L172](../../module/cms.video_editor/pub/timeline.mjs#L171-L172) — ohne Pointer-Capture / `pointercancel` bleibt `inBatch` hängen.
- **`cms.image_editor`: `setMeta()` kann `NaN` für `hpos`/`vpos` schreiben**: [service.ts#L34-L37](../../module/cms.image_editor/lib/service.ts#L34-L37) ohne `Number.isFinite()`.
- **`cms.backend.system.api`: Query-Felder landen im Body bei gemischtem Schema**: [main.js#L74](../../module/cms.backend.system.api/pub/main.js#L74) prüft `r.hasQuery && !r.hasInput` statt die Feldsektion.
- **Leaked Observer/Listener/Timer bei Node-Teardown**: [cms.backend.ai.agents/pub/main.js#L224](../../module/cms.backend.ai.agents/pub/main.js#L224) (`ResizeObserver`), [cms.cont.my.tasks/pub/main.js#L29-L38](../../task/cms.cont.my.tasks/pub/main.js#L29-L38) (`later`-Timer nicht am `signal` geleert).
- **Parallele `t()`-Aufrufe pro Zeile in `.map()`**: [superuser.security.oauth_server/render.ts#L89](../../module/cms.backend.superuser.security.oauth_server/render.ts#L89), [superuser.security.suspects/plugin.ts#L53-L55](../../module/cms.backend.superuser.security.suspects/plugin.ts#L53-L55) (Kollisionsgefahr in `smalltext` bei kaltem Cache).
- **`cms.cont.event`: Kategorie-Feed nutzt die Zeitzone der Kategorie statt die des Events**: [feed.ts#L47-L50](../../module/cms.cont.event/feed.ts#L47-L50).
- **`cms.cont.table`: Null-Dereferenz bei Paste ausserhalb einer Zelle**: [edit.mjs#L48-L52](../../module/cms.cont.table/pub/edit.mjs#L48-L52) (`targetTd.cellIndex`).
- **`ai.chatgpt`: `disconnect` blockiert bei fehlgeschlagenem Remote-`revoke()`**: [plugin.ts#L89-L90](../../module/ai.chatgpt/plugin.ts#L89-L90) — `remove()` läuft nie, wenn OpenAI-Revoke fehlschlägt.
- **`locale.country`: Seed enthält noch das aufgelöste `AN`; Länder ohne Währung** (`BQ`, `CW`, `SX`, `SS`, `GS`, `SH`, …): [data.ts](../../module/locale.country/lib/data.ts).
- **`ops/cms.backend.hosting`: `serve()` kehrt vor `listen`/`chmod` zurück**: [helper.ts#L446](../../ops/cms.backend.hosting/host/helper.ts#L446) — und [hosting.backup/host/helper.ts#L1011-L1015](../../ops/cms.backend.hosting.backup/host/helper.ts#L1011-L1015) räumt den 30-s-Timer in `authFinish` nicht auf.
- **`wp`-Bugs**: [cms.backend.cms.wp_media/pub/main.js#L5-L8](../../wp/cms.backend.cms.wp_media/pub/main.js#L5-L8) (`clipboard.writeText` ohne `catch`), [cms.cont.wp.reactions/plugin.ts#L25-L40](../../wp/cms.cont.wp.reactions/plugin.ts#L25-L40) (unbegrenzte Inkremente ohne Session), [cms.backend.system.wp_webhooks/plugin.ts#L25-L37](../../wp/cms.backend.system.wp_webhooks/plugin.ts#L25-L37) (Backend-Formular prüft `isSafeWebhookUrl` nicht).
- **`meta/migrate_*`**: [migrateL1.ts#L121-L123](../../meta/migrate_from_php/migrateL1.ts#L121-L123) wendet `usr`-Spaltenumbenennungen global auf `ref_label`/`ref_where` aller Tabellen an; mehrere CLI-Skripte ([import.ts#L231-L237](../../meta/migrate_from_php/accounting/import.ts#L231-L237) u. a.) nutzen Deno-only-Globals statt Node/Bun-kompatibler APIs.
- **SQLite: ein fremder Zugriff lässt Schreibzugriffe sofort scheitern**: [SqliteDriver](../../module/core/lib/db/SqliteDriver.ts#L44) setzt kein `busy_timeout`. Schliesst ein anderes Programm (Kontrollabfrage, Backup) gerade seine Verbindung, enden Inserts für `sess`, `client` und Fehlerberichte mit `database is locked`. Auf s4 bei `projects/zuschlagen.ch` am 24.12.2026 57-mal, zeitgleich mit lesenden Abfragen von aussen; bei schwups.ch 12-mal in sieben Tagen (Ursache dort ungeprüft). Idee: `PRAGMA busy_timeout` von wenigen hundert Millisekunden; es blockiert den Prozess nur im Konfliktfall.
- **Abgestürzter Baustein ergibt eine leere Seite mit Status 200**: [Node.ts#L240](../../module/cms/lib/Node.ts#L240) ersetzt ihn für Besucher durch `<div></div>`. Ist es der Hauptinhalt, sieht der Besucher nichts, Suchmaschinen nehmen die leere Seite auf, und Überwachungen melden «in Ordnung». Aufgefallen in `projects/zuschlagen.ch` (Detailseite, vergessener Import). Denkbar: bei Fehlern im Inhalt der aufgerufenen Seite Status 500 setzen und einen kurzen Satz zeigen.
