# qino Feedback

Gaps, bugs and friction found while using qino.

- Link where it was found; hit again → add the location (upvote), raise priority if needed
- Done → delete right away
- Keep it short, no history

- **Sehr grosse Kontosalden können den Jahresabschluss blockieren.** [book](../../fin/fin.accounting/mod.ts#L50) prüft jede Buchungszeile einzeln. Übersteigt die [Summe](../../fin/fin.accounting/mod.ts#L130) den sicheren Ganzzahlbereich von JavaScript, bricht Node mit SQLite beim Lesen ab. Im Grenztest mit einem Saldo von `9007199254741004` Untereinheiten reproduziert.

- **Der Bildeditor schliesst auch, wenn das Speichern scheitert.** [upload()](../../module/cms.image_editor/pub/dbFileImageEditor.js#L181) wertet die Antwort nicht aus: `qgfileUpload` meldet Fehler (HTTP 403, 500, Netz weg) als `{ error }` an denselben `complete`. Der Editor lädt die Bilder neu und schliesst ohne Rückfrage, die Bearbeitung ist verloren.

- **Im Backend bleiben gescheiterte API-Aufrufe unsichtbar.** Nur der Edit-Modus meldet sie allgemein ([inline.js](../../module/cms.frontend/pub/inline/inline.js#L280)). Auf Backend-Seiten zeigt sie nur, wer selbst fängt, wie [nodePanel.execute](../../module/cms.backend/pub/js/node.mjs#L17). Sonst passiert bei Netz weg oder HTTP 500 scheinbar nichts:
  - Der Knopf bleibt gesperrt: [db.merge](../../module/cms.backend.superuser.db.merge/pub/main.js#L28), [db.processes](../../module/cms.backend.superuser.db.processes/pub/main.js#L62), [dbfiles](../../module/cms.backend.superuser.dbfiles/pub/main.js#L30), [shop.orders](../../shop/cms.backend.shop.orders/pub/main.js#L9).
  - Der neue Wert steht im Feld, als wäre er gespeichert: [Settings-Editor](../../module/core/pub/js/SettingsEditor.mjs#L131) (nur `console.error`), [Benutzer](../../module/cms.backend.users/pub/main.js#L74), [Gruppen](../../module/cms.backend.groups/pub/main.js#L36).

- **Zwei KI-Chats verlieren die Frage, wenn das Senden scheitert.** Der [Chat im Edit-Modus](../../module/cms.frontend.ai.chat/pub/chat.js#L268) und der im [Backend](../../module/cms.backend.ai.chat/pub/main.js#L156) leeren das Feld und melden nur den Fehler. Die Frage steht im Verlauf, als wäre sie angekommen. [ai.agents](../../module/cms.backend.ai.agents/pub/main.js#L94) setzt sie dagegen wieder ins Feld.

- **Im Video-Editor bricht das Ziehen mit dem Finger ab.** Weder die [Vorschau](../../module/cms.video_editor/pub/editor.mjs#L198) noch die [Zeitleiste](../../module/cms.video_editor/pub/timeline.mjs) setzt `touch-action`. Ist die Seite scrollbar, übernimmt der Browser nach der ersten Bewegung und schickt `pointercancel` (Vorschau: in Chrome geprüft).

- **Vier Ops-Testsuiten hängen von der Reihenfolge ab.** Mit Seed `261226` scheitern bei Bun (`--randomize`) 17 Tests und bei Deno (`--shuffle`) zehn in [AI-Proxy](../../ops/ai.proxy/tests/proxy.test.ts#L114), [Sites-Backend](../../ops/cms.backend.sites/tests/sites.test.ts#L37), [Registrierung](../../ops/cms.cont.sites.signup/tests/signup.test.ts#L192) und [Sites](../../ops/sites/tests/sites.test.ts#L303). Beispielsweise schliesst ein Registrierungstest den gemeinsamen Socket und stellt ihn für nachfolgende Tests nicht wieder her.

- **Zwei Tests bestehen trotz fehlender Messaging-Tabellen.** Der [Passwort-Reset-Test](../../module/cms.cont.password_reset/tests/reset.test.ts#L69) zählt drei Tickets, obwohl alle drei Versandversuche unter Bun an `message_template` scheitern. Beim [Abmeldetest](../../module/messaging/tests/unsubscribe.test.ts#L59) fehlt für [received()](../../module/messaging/lib/track.ts#L55) die Tabelle `message_delivery`. Die Testdatenbanken ergänzen und die Hintergrundarbeit vor den Assertions abwarten.

- **Ein Pflichtfeld mit `disable_if` macht das Formular unabsendbar.** Solange die Bedingung gilt, sendet der Browser das abgeschaltete Feld nicht, der [Server](../../module/cms.cont.form.fields/plugin.ts#L77) meldet es aber als leeres Pflichtfeld. Mit `kind=private` und `disable_if: "kind=private"` nachgestellt: ein Fehler, kein Eintrag. Der Server müsste die Bedingung selbst auswerten.

- **Beim Einzelcheck des Mietkalenders fehlen zwei Felder am Typ `Product`.** `deno check shop/cms.cont.shop.rent/plugin.ts` kennt [`rent_interval` und `rent_capacity`](../../shop/cms.cont.shop.rent/plugin.ts#L25) nur mit der [Typ-Erweiterung im Plugin](../../shop/cms.shop.rent/plugin.ts#L14). Importiert wird die öffentliche API aus `mod.ts`. Der Gesamtcheck verdeckt das.
- **Beim Blättern kann sich der Rechnungsfilter ändern.** Bei `?status=open&status=paid` liest die [Liste](../../fin/cms.backend.fin.invoice/render.ts#L86) mit `get()` den ersten Wert. Der [Pager](../../fin/cms.backend.fin/mod.ts#L169) übernimmt mit `Object.fromEntries` den letzten. Im erzeugten Link für Seite 2 steht dann `status=paid`.
- **Deno 2.9.10 ist beim [parallelen Testlauf](../../deno.json#L138) einmal abgestürzt.** Unter Linux x86_64 meldete ein Tokio-Worker `RefCell already borrowed` in `libs/core/modules/map.rs:211:30`. Zwei vollständige Wiederholungen mit `RUST_BACKTRACE=1` bestanden. Kein einzelner Test als Auslöser identifiziert.
- **Sites meldet nach dem Schliessen der Datenbank weitere Schreibzugriffe.** In den [Sites-Tests](../../ops/sites/tests/sites.test.ts#L146) protokolliert Deno trotz bestandener Tests `database is not open` für Session-Updates und Fehlerberichte. Ausstehende Hintergrundarbeiten beim [Beenden der App](../../ops/sites/lib/Pool.ts#L529) prüfen.
- **`ai.web` liest jede Seite als UTF-8.** [source()](../../module/ai.web/mod.ts#L80) und der [eigene Leser](../../module/ai.web/readers/fetch.ts) übergehen den Zeichensatz, den der Server nennt. Umlaute älterer Latin-1-Seiten kommen als `�` an.
- **Fehlerberichte können in der falschen App landen.** [reportingApp](../../module/error_report/plugin.ts#L150) nimmt ohne Request die zuerst registrierte App. [addReport](../../module/error_report/plugin.ts#L141) schreibt dann Meldung und Backtrace in deren Datenbank. Den Bericht nur im Prozesslog zu lassen ist keine Lösung, Fehler müssen zentral auswertbar bleiben. Mit dem echten Reporter-Hook unter Bun und zwei simulierten Apps geprüft. Nach Umkehr der Startreihenfolge wechselte auch die Ziel-App.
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
- **`u2.assets()` leaves elements undefined with u2 2.0**: since beta.10 an element or attribute file only exports its class, but `assets` links it as a plain script. A page without `u2/auto.js` shows the fallback text instead of the icon. `module/u2/mod.ts` `assets`; hit in `projects/life-saver.ch` (`cms.layout.cd`, pinned to 1.8.53 since). Idea: from 2.0 load them through u2's `useEl`/`useAttr`. Same in `module/cms.cont.my.totp/plugin.ts:13` (QR code for setting up, not reproduced there) and `projects/stehtrum.ch/module/cms.cont.market/pub/main.js` (`printing` imports and defines the element itself). `qrcode.js` also loads its generator from jsDelivr, which `uncdn` only redirects after an import map and CSP entry of its own.
- **Konto-Formulare ohne Abstände in Layouts mit u2 1.x**: `cms.cont.my.address`, `my.emails`, `my.password`, `my.phones` und `my.profile` nutzen `u2-stack` ([my.address](../../module/cms.cont.my.address/plugin.ts#L13)), die Klasse gibt es erst ab u2 2.0. [standard.2](../../module/cms.layout.standard.2/plugin.ts#L16) ist auf 1.6.0 gepinnt, `standard.1`, `claude1`, `deck.1` und `houdini` ebenso (1.4.6 bis 1.8.0). gcdn.li antwortet auf die fehlende Datei mit Status 200 und `[]`, darum fällt es nur in der Browser-Konsole auf („u2: project not found: class/stack“).
- **`Node.cont()` / `Node.child()` legen beim gleichzeitigen Erstaufruf doppelt an**: [Node.ts](../../module/cms/lib/Node.ts#L742) sucht den Namen und erstellt ihn sonst. Zwei parallele `node.cont("main", …)` auf einer leeren Seite ergeben zwei Knoten `main` (nachgestellt mit SQLite). Es gibt keinen Unique-Index auf `basis, name`, also auch keinen Fehler. Ein gemeinsames Promise könnte mit einer offenen Transaktion auf sich selbst warten.
- **Stylesheet order depends on timing**: nested nodes add their css while rendering in parallel, so the first render after a start can link the same files in another order than later ones; with equal specificity another rule wins. `module/cms/lib/Node.ts` `html`, seen on two pages of z3280-murten.ch (Deno and Bun alike).
- **Remember-Me greift nicht für passwort-/usernamelose Accounts**: [login.ts#L43-L44](../../module/core/lib/auth/login.ts#L43-L44), [L65](../../module/core/lib/auth/login.ts#L65), [L155-L157](../../module/core/lib/auth/login.ts#L155-L157). Auch [stehtrum.ch](../../../../projects/stehtrum.ch/module/market/lib/signin.ts) (Anmeldung per Mail-Link, Umweg: zufälliges Passwort, das niemand kennt).
- **Fehlerberichte: `unsupported_ua` wird nie gesetzt** (#280): `m_error_report.unsupported_ua` bleibt immer 0 („oldies"-Balken in [cms.backend.superuser.error_report/plugin.ts#L162](../../module/cms.backend.superuser.error_report/plugin.ts#L162)); in `addReport()` ([error_report/plugin.ts#L136](../../module/error_report/plugin.ts#L136)) gegen browserCheck-Mindestversionen prüfen oder Anzeige streichen.
- **Kleine UI-/i18n-Mängel** (Bedienbarkeit: [a11y.md](a11y.md)): `externMediaDialog` ([rte.js#L169-L205](../../module/cms.frontend/pub/inline/rte.js#L169-L205)) wird an `document.body` statt `cms.panelRoot` angehängt (verliert CMS-Styles; beim Umhängen muss die Markierung `.cmsExtMediaHighlight` im Dokument bleiben, sie trifft Elemente der Seite); `cms.image_editor` ([imageEditor.js#L191-L237](../../module/cms.image_editor/pub/imageEditor.js#L191-L237)) hat hartcodierte deutsche Texte statt `t`.
- **`wp.shop_extras`: Storno entzieht auch von Hand vergebene Gruppen**: [plugin.ts#L31-L46](../../wp/wp.shop_extras/plugin.ts#L31-L46) entfernt `usr_grp`, sofern keine andere bezahlte Bestellung die Gruppe gibt; woher eine Mitgliedschaft stammt, hält die Tabelle nicht fest.
- **`wp.taxonomy`: Archiv paginiert vor `isReadable()` & Tag-Cloud zählt private Seiten**: [plugin.ts#L59-L61](../../wp/cms.cont.wp.taxonomy/plugin.ts#L59-L61), [L95-L115](../../wp/cms.cont.wp.taxonomy/plugin.ts#L95-L115).
- **`fin.payment.saferpay`: `fetch()` ohne Timeout**: [api.ts#L41-L54](../../fin/fin.payment.saferpay/lib/api.ts#L41-L54) setzt kein `AbortSignal.timeout(...)`, anders als alle anderen Payment-Provider. Vorher klären, was bei einem Abbruch mitten im `Capture` gilt: Die Zahlung kann dann bei Saferpay schon gebucht sein.
- **`cms.shop.rent`: `timeSelector()` matcht leer/ungültig auf jeden Zeitpunkt**: [selector.js#L18-L20](../../shop/cms.shop.rent/pub/selector.js#L18-L20) — bei leerem/fehlerhaftem Selektor liefert `[].every(...)` immer `true`.
- **MySQL `MATCH ... AGAINST (... IN BOOLEAN MODE)` ohne Escaping**: [superuser.dbfiles/plugin.ts#L97](../../module/cms.backend.superuser.dbfiles/plugin.ts#L97), [requests.log/plugin.ts#L115](../../module/cms.backend.superuser.requests.log/plugin.ts#L115), [cms/api-exports.ts#L288](../../module/cms/api-exports.ts#L288) — Operatoren (`+`, `-`, `*`, `(`, `)`, `"`, `~`, `<`, `>`, `@`) brechen die Query.
- **`audioDecode`: liefert JPEG-Cover-Art als `image/png` aus**: [ffmpeg.ts#L9-L18](../../module/core/lib/transform/ffmpeg.ts#L9-L18), [audioDecode.ts#L28-L31](../../module/core/lib/transform/transformers/audioDecode.ts#L28-L31) — `-vcodec copy` kopiert den eingebetteten JPEG-Bitstream unverändert in `audio-cover.png`. Mit ImageMagick ohne Wirkung, weil danach neu kodiert wird (geprüft mit `fmt: png`); offen nur ohne ImageMagick.
- **`magick.ts`: `identify()` zählt nicht zum Prozesslimit**: [magick.ts#L85](../../module/core/lib/transform/magick.ts#L85) startet es ausserhalb von `limited()`. Darin müsste es hinter laufenden Umrechnungen warten, das macht kleine Anfragen langsamer.
- **Suche nach Bedeutung scheitert auf jeder Site ohne Jina-Schlüssel**: [ai.embed](../../module/ai.embed/plugin.ts#L49) legt bei der Installation eine Sammlung für `jina-embeddings-v5-omni-small` an. `/api/cms.embed/search?search=` antwortet dann mit 500, `cms.cont.search.embed` zeigt Besuchern einen Modulfehler. Nachgestellt auf einer frischen Site.
- **Fin-API prüft `from`/`to` nicht**: Die Abfragen `fin.accounting/accounts`, `/entries` und `fin.accounting.ch/vat` nehmen jeden Text. Auf Postgres endet ein ungültiges Datum im Serverfehler, SQLite und MariaDB liefern still nichts.
- **Nach einer Transaktion kann ein alter Stand im Cache bleiben**: Liest jemand von ausserhalb, während eine Transaktion offen ist, bekommt er den letzten Commit, und Zeilen ([DbRow.$receive()](../../module/core/lib/db/DbRow.ts#L101)) und Texte ([DbTextLang.get()](../../module/core/lib/DbTextManager.ts#L95)) behalten ihn auch nach dem Commit. Knoten und Adressen leeren ihre Caches dann nochmals (`Node.#clear`). Betrifft Postgres/MariaDB, SQLite nur bei Transaktionen über 2 s ([READ_WAIT_MS](../../module/core/lib/db/SqliteDriver.ts#L29)). Am Code gelesen, nicht nachgestellt. Ebenfalls offen auf SQLite: Liest ein Besucher eine Einstellung zum ersten Mal, legt [SettingItem.reader](../../module/core/lib/SettingItem.ts#L17) sie an; dieses Schreiben wartet weiterhin, und eine Transaktion, die darauf wartet, blockiert bis zu 30 s.
- **DB-Manager: Ansicht „Diff“ geht nur auf MySQL/MariaDB**: [diff.ts#L54](../../module/cms.backend.superuser.db/view/diff.ts#L54) nutzt [schemaFromDb](../../module/core/deps.ts#L19) aus item.js in der MySQL-Fassung; auf SQLite steht statt der Ansicht ein Fehler (`near "SHOW"`). item.js hat `from-db.js` auch für SQLite und Postgres.
- **Eine einzige nicht abgefangene Promise-Ablehnung beendet den ganzen Server**: `@nuxodin/reporter` meldet sie und ruft dann `process.exit(1)`; danach ist die Site bis zum Neustart weg. Es reicht ein Baustein, der ein Promise ins Template setzt und im selben Template danach synchron wirft: das erste Promise wartet niemand mehr ab. Aufgefallen mit einer kaputten Währung in [orderTable()](../../shop/cms.shop/lib/view.ts#L32). Nur der [Sites-Pool](../../ops/sites/lib/Pool.ts#L503) protokolliert und läuft weiter. Vorschlag: das Verhalten für Ablehnungen überall gleich, protokollieren statt beenden.
- **Test `locale.geoip: loads in the background …` hängt von der Reihenfolge ab**: Die Tabellen gelten pro Prozess ([mod.ts#L18](../../module/locale.geoip/mod.ts#L18)). Läuft der [Panel-Test](../../module/cms.backend.config.locale.geoip/tests/panel.test.ts#L31) im selben Prozess vorher, ist `dbip` schon geladen und [geoip.test.ts#L52](../../module/locale.geoip/tests/geoip.test.ts#L52) scheitert mit `AU` statt `undefined`. Einzeln läuft er immer durch.
- Der [Test für Produktdaten in Suchmaschinen](../../shop/cms.cont.shop.product/tests/product.test.ts#L10) scheiterte in zwei seriellen Bun-Gesamtläufen und bestand im dritten. Mit `bun test ./shop/` bestanden alle 48 Shop-Tests. Ursache offen.
- **Link „Zum Backend“/„Zur Website“ führt manchmal zur Startseite statt zur letzten Seite**: [cms.frontend/plugin.ts#L260](../../module/cms.frontend/plugin.ts#L260) liest `settings.cms[otherKey]()` synchron. Ist die Einstellung noch nicht geladen, ist sie leer.
- **`cms.text`: `translateText()` übersetzt mit „auto“ aus der letzten Sprache mit Text**, nicht aus der ersten oder der Standardsprache. [api.ts#L107-L115](../../module/cms.text/api.ts#L107-L115) (ohne `break`, wie in v9).
- **Fest englische Texte trotz vorhandenem `t`**: Oberfläche des [Video-Editors](../../module/cms.video_editor/pub/editor.mjs#L401) und von `cms.versions` ([viewer.mjs](../../module/cms.versions/pub/viewer.mjs)), ausserdem [translate.export](../../module/cms.backend.config.translate.export/pub/main.js#L9), [Browserprüfung](../../module/cms.frontend/pub/js/browserCheck.js#L38), [Pexels](../../module/cms.filebrowser.pexels/pub/init.mjs#L20), die Filteranzeige in [cms.cont.wp.blog](../../wp/cms.cont.wp.blog/plugin.ts#L265), [fileEditor](../../module/fileEditor/view/codemirror.ts#L63), [hosting](../../ops/cms.backend.hosting/pub/main.js#L44) und [hosting.backup](../../ops/cms.backend.hosting.backup/pub/main.js#L89). Die ganze Oberfläche ist englisch in `superuser.db.cleanup`, `superuser.db.merge` und `domain_monitor`, deutsch in `cms.cont.jassen`. Ebenso ohne `t` (Durchgang 27.12.2026): ganze Oberfläche in [security.auth](../../module/cms.backend.superuser.security.auth/plugin.ts) samt [api_keys](../../module/cms.backend.superuser.security.auth.api_keys/plugin.ts), [totp](../../module/cms.backend.superuser.security.auth.totp/plugin.ts#L27), [oauth](../../module/cms.backend.superuser.security.auth.oauth/plugin.ts) und [webauthn](../../module/cms.backend.superuser.security.auth.webauthn/plugin.ts), [system.api](../../module/cms.backend.system.api/plugin.ts), [ai.embed](../../module/cms.backend.ai.embed/plugin.ts#L28). Einzelne Texte: [Cron-Takt](../../module/cms.backend.system.cron/render.ts#L97), [SEO-Gruppen](../../module/cms.backend.cms.seo/render.ts#L24), [SEO-Audit](../../module/cms.backend.cms.seo.audit/audit.ts#L41), [SEO-Ranking](../../module/cms.backend.cms.seo.ranking/pub/main.js#L58), [error_report](../../module/cms.backend.superuser.error_report/plugin.ts#L290), [ai.web](../../module/cms.backend.ai.web/pub/main.js#L30), [SettingsEditor](../../module/core/pub/js/SettingsEditor.mjs#L51), [Überschriften im Texteditor](../../module/cms.frontend/pub/inline/rte.js#L53), [Seitenbaum „(no text)“](../../module/cms.backend.cms.tree/mod.ts#L81), [fin-Verweise](../../fin/cms.backend.fin/mod.ts#L187), [wp.comments](../../wp/cms.cont.wp.comments/plugin.ts#L80), [wp.reviews](../../wp/cms.cont.wp.reviews/plugin.ts#L58), [wp.share](../../wp/cms.cont.wp.share/plugin.ts#L44), [wp.code](../../wp/cms.cont.wp.code/pub/main.js#L8), [wp_media](../../wp/cms.backend.cms.wp_media/plugin.ts#L12), [wp_acf](../../wp/cms.backend.cms.wp_acf/pub/main.mjs#L285), [SEO-Einstellungen](../../module/cms.backend.cms.seo/pub/main.js#L248), [wp.consent](../../wp/wp.consent/plugin.ts#L35), die Erfolgsmeldungen in [cms.backend.cms.wp_comments](../../wp/cms.backend.cms.wp_comments/plugin.ts#L32), [cms.backend.cms.wp_taxonomy](../../wp/cms.backend.cms.wp_taxonomy/plugin.ts#L49), [cms.backend.cms.wp_seo_audit](../../wp/cms.backend.cms.wp_seo_audit/plugin.ts#L47), [cms.backend.cms.wp_translations](../../wp/cms.backend.cms.wp_translations/plugin.ts#L34) und [cms.backend.system.wp_webhooks](../../wp/cms.backend.system.wp_webhooks/plugin.ts#L38).
- **`wp.consent` schaltet nie etwas frei**: [consent.js#L32-L43](../../wp/wp.consent/pub/consent.js#L32-L43) wartet auf `u2-cookiebanner-accept`/`-decline`, u2 sendet aber `u2-cookiebanner-consent` am `window` (`detail.consent` je Kategorie, auch beim nächsten Seitenaufruf) und merkt sich die Wahl im Cookie, nicht im `localStorage`. Blockierte Skripte bleiben also auch nach der Zustimmung aus, „Einstellungen öffnen“ wirkt nicht, und eine neue `version` fragt nicht neu. Text und Datenschutz-Link erwartet u2 als Attribute (`message`, `policy-link`), der [Inhalt](../../wp/wp.consent/plugin.ts#L38) wird überschrieben. Zu klären: wie die Kategorien (`external`) auf die von u2 abgebildet werden.
- **Rekursionssperre gilt für die ganze Anfrage statt für die Verschachtelung**: [Node.html()](../../module/cms/lib/Node.ts#L182-L195) merkt sich laufende Knoten in `cmsCtx(ctx).renderPath`. Steht derselbe Knoten zweimal auf einer Seite (z.B. über `wp.reusable`) und beginnt der zweite, während der erste noch rendert, fehlt er. Nur weil zwischen Prüfung und Eintrag ein `await` liegt, kommen gleichzeitig gestartete durch. Sauber wäre der Pfad der umgebenden Knoten (`AsyncLocalStorage`, wie [wp.reusable](../../wp/cms.cont.wp.reusable/plugin.ts#L15)).
- **Logo-Link führt im Unterpfad aus der Site hinaus**: fest `href="/"` in [standard.1](../../module/cms.layout.standard.1/template.html#L5), [standard.2](../../module/cms.layout.standard.2/template.html#L5), [studio.1](../../module/cms.layout.studio.1/template.html#L16) und [deck.1](../../module/cms.layout.deck.1/template.html#L5). Direkt auf einer Domain stimmt er; im Lab (`/sqlite/`) landet man auf der Lab-Übersicht. Vorerst bewusst so gelassen; kein eigener `templatePlaceholder` dafür.

- **`cms.cont.jassen`: `tschau`-Modus prüft `table.turn` nicht & `draw()` fällt auf `jass` durch**: [hub.ts#L601-L610](../../extras/cms.cont.jassen/hub.ts#L601-L610), [L818-L835](../../extras/cms.cont.jassen/hub.ts#L818-L835) — in `tschau` kann jeder jederzeit spielen/ziehen, und `draw()` zieht auch im `jass`-Modus vom unverteilten Stapel.
- **`fin.payment.bitcoin`: `payment.id` als BIP84-Adressindex überschreitet das Gap-Limit**: [provider.ts#L80](../../fin/fin.payment.bitcoin/lib/provider.ts#L80) nutzt `Number(payment.id)` direkt; unbezahlte Checkouts oder andere Provider treiben den Index über das 20-Adressen-Limit hinaus.
- **`cms.backend.cms.seo.insights`: SQL-`LIMIT` greift vor Bot- und Pfad-Filter**: [insights.ts#L179-L221](../../module/cms.backend.cms.seo.insights/insights.ts#L179-L221) schneiden `uaRows`/`refRows`/`urlRows`/`prevRows` auf 500/1500 Zeilen ab, bevor Bots, interne Referrer und ignorierte Pfade entfernt werden.
- **`cms.backend.cms.seo.insights`: Hartcodierte Hex-Farben im Stylesheet**: [main.css#L25-L28](../../module/cms.backend.cms.seo.insights/pub/main.css#L25-L28), [L51-L67](../../module/cms.backend.cms.seo.insights/pub/main.css#L51-L67) verwenden ~14 feste Hex-Werte statt Theme-/u2-Variablen (bricht Dark Mode).
- **`cms.backend.cms.history`: SQL-Fehler verschluckt**: [plugin.ts#L54](../../module/cms.backend.cms.history/plugin.ts#L54), [L173](../../module/cms.backend.cms.history/plugin.ts#L173) — `.catch(() => [])` verbirgt DB-Fehler.
- **`cms.backend.event`: Paginierung prüft `LIMIT` vor `visible(item)`**: [render.ts#L55-L64](../../module/cms.backend.event/render.ts#L55-L64), [L98](../../module/cms.backend.event/render.ts#L98) — unlesbare Events führen zu unterfüllten Seiten oder „No entries found.“ neben einem „Next“-Link.
- **`cms.cont.dbrow`: fehlende Datei-Tile-Styles und `u2-ico`-Assets**: [plugin.ts#L38](../../module/cms.cont.dbrow/plugin.ts#L38), [main.css#L1-L8](../../module/cms.cont.dbrow/pub/main.css#L1-L8) — nutzt `show()`/`pub/main.js` von `dbtable`, lädt aber weder `ico.js`/`ico.css`/`unstyle.css` noch die `.-tile`/`.-box`/`.-remove`/`.-hint`/`.-fileDrag`-Styles.
- **`cms.cont.event.category`: SQL-Paginierung vor `item.isReadable()`**: [plugin.ts#L28-L33](../../module/cms.cont.event.category/plugin.ts#L28-L33) wendet `LIMIT`/`OFFSET` vor der Leserechtsprüfung an (unterfüllte Seiten, verschobene Offsets).
- **`cms.layout.houdini.2`: exportiert kein `api` (`ApiTree`)**: [plugin.ts#L5-L15](../../module/cms.layout.houdini.2/plugin.ts#L5-L15) delegiert `cms.node`, lässt aber den `api`-Export von `cms.layout.houdini` weg (`codefiles`-Endpunkte für AI-Agenten fehlen).
- **`cms.versions`: `versProtocolForNode` übersieht `_vers_page_file` und entfernte Dateien/Texte**: [serverInterface.ts#L93-L99](../../module/cms.versions/serverInterface.ts#L93-L99) fragt `page_file` nicht direkt ab und löst `text_lang`/`file` über den aktuellen Head `spaceView(..., 0)` auf.
- **`safeFetch()` versucht nur die erste Adresse**: [fileStream.ts#L195](../../module/core/lib/fileStream.ts#L195) nimmt immer IPv4, wenn es eine gibt. Auf einem Server nur mit IPv6 scheitern Ziele mit beidem, und fällt die erste Adresse aus, wird keine zweite versucht.
- **`emailguard`: einfach gequotetes Attribut mit `>` vor `@` wird zerbrochen**: [plugin.ts#L44-L53](../../module/emailguard/plugin.ts#L44-L53) prüft nur `"` und nicht `'`, sodass z. B. `<img alt='1 > 0, a@b.com'>` Decoy-`<span>`-Markup ins Attribut injiziert. Ebenso bringt ein einzelnes `"` im Text die Zählung durcheinander. `'` mitzuzählen träfe jeden Apostroph, sauber geht es nur mit einem Tag-Parser.
- **`security`: `spam.ts` merkt sich Spam-Urteile dauerhaft ohne TTL/Release**: [spam.ts#L31-L42](../../module/security/lib/spam.ts#L31-L42), [L60-L64](../../module/security/lib/spam.ts#L60-L64) — `verdicts` hat weder Ablauf noch Verfall und wird von `guard.ts` `release()` nicht geleert (trifft NAT-IPv4 / `/64`-IPv6).
- **`seo`: Cache bleibt bei Änderung über generische Settings bis zu 1 h veraltet**: [plugin.ts#L263-L275](../../module/seo/plugin.ts#L263-L275), [L518-L547](../../module/seo/plugin.ts#L518-L547) — `invalidateCache()` läuft nur in den eigenen API-Endpunkten, nicht beim Schreiben von `seo.blockIndexing`/`robots`/`llms` über die Settings-API.
- **`social`: ein Beitrag kann doppelt hinausgehen.** [`publish()`](../../module/social/mod.ts#L77) legt die Zeilen sofort fällig an und sendet selbst; läuft währenddessen die minütliche [`outbox`](../../module/social/mod.ts#L140), nimmt sie dieselben, noch nicht als gesendet markierten Zeilen. Bluesky und Mastodon erkennen das am Schlüssel, Telegram und Threads nicht. Aus dem Code gelesen, nicht nachgestellt.
- **`social.bluesky`: `targets()`/`publish()` rufen `createSession` ohne Cache immer neu auf**: [mod.ts#L27-L53](../../module/social.bluesky/mod.ts#L27-L53) — unnötiger Auth-Roundtrip pro Aufruf und Risiko für Bluesky-Rate-Limits.
- **`cms.backend.hosting.backup`: `assign` & `schedule` laufen parallel ohne Lock**: [helper.ts#L450-L484](../../ops/cms.backend.hosting.backup/host/helper.ts#L450-L484), [L1027](../../ops/cms.backend.hosting.backup/host/helper.ts#L1027) — stehen in `CONCURRENT` und können sich beim Read-Modify-Write auf `databasesFile`/`skipFile` überschreiben.
- **`cms.shop.rent`: `shop:ordered` bucht ohne erneute `free()`-Prüfung oder Sperre**: [plugin.ts#L99-L105](../../shop/cms.shop.rent/plugin.ts#L99-L105) — parallele Checkouts für den letzten freien Termin können beide `shop:line-check` passieren und überbuchen.
- **`cms.backend.cms.wp_posts`: Entwürfe benannter Seiten verschwinden aus der Übersicht**: [plugin.ts#L183](../../wp/cms.backend.cms.wp_posts/plugin.ts#L183) filtert mit `!p.vs.name || p.vs.searchable`, sodass eine benannte Seite nach dem Zurücksetzen auf Entwurf (`searchable: false`) aus Liste und Draft-Tab fällt.
- **`cms.backend.cms.wp_posts`: „Duplicate“ kopiert nur einen Teil der Seite**: [plugin.ts#L150-L160](../../wp/cms.backend.cms.wp_posts/plugin.ts#L150-L160) übernimmt nur `cms.cont.text` direkt im Hauptbereich und nur die aktuelle Sprache. Bilder, Abschnitte und andere Bausteine fehlen ohne Hinweis.
- **`wp.workflow`: Lock-Banner mit festen hellen Farben und englischem Text**: [lock.js#L19](../../wp/wp.workflow/pub/lock.js#L19).

---

## Code-Review Issues

Review-Funde aus Codex, Claude, Gemini, Mistral und einem Security-Scan (zuletzt 2026-12-25 statisch gegen den Code abgeglichen). Vor jeder Umsetzung Code-Link, Reproduzierbarkeit und gewünschtes Verhalten prüfen.

- Wichtigkeit und Aufwand: 1–5 Sterne. Punkte = Wichtigkeit × (6 − Aufwand).
- Erledigtes wird gelöscht, nicht als „done“ markiert.
- Zurückgestelltes steht in [ideas.md](ideas.md#zurueckgestellt).

| Issue | Wichtigkeit | Aufwand | Punkte | Zeilen Code |
| --- | ---: | ---: | ---: | ---: |
| 330. `DbTable.ensure()` TOCTOU: parallele Erst-Writes werfen statt upzudaten | **** | ** | 16 | +20 |
| 292. Row-Cache sieht Writes per rohem SQL nicht | **** | *** | 12 | +30 |
| 299. Nicht abgewartete Session-Writes (samt CSRF-Token) fehlen dem nächsten Request | *** | ** | 12 | +25 |
| 304. `fin`: Währungs-Check, MWST & Races | **** | *** | 12 | +60 |
| 305. `shop`: Stock/Rent-Lücken & Storno | **** | *** | 12 | +80 |
| 309. `DbFile`: veralteter Cache nach `extractText()` | *** | ** | 12 | +20 |
| 310. `SettingItem`: Skalar-Overwrite lässt verwaiste Kinder stehen | *** | ** | 12 | +15 |
| 313. PHP-Migration: MySQL-only `ALTER TABLE MODIFY COLUMN` | *** | ** | 12 | +30 |
| 326. `shop`: Mengenrabatt-Vorschau & Versandfrei-Grenze | *** | ** | 12 | +25 |
| 331. `patch`-Migration: `required` ohne Default bricht Postgres-Boot dauerhaft | **** | *** | 12 | +15 |
| 333. `fin.payment.create()`: TOCTOU erzeugt zwei QR-Rechnungen pro Doppelklick | **** | *** | 12 | +10 |
| 342. `sandbox`: Handle-Leak bei Init-Fehler | * | ** | 4 | +5 |
| 258. App-Lifecycle bei Re-Init und Shutdown unvollständig | *** | *** | 9 | +100 |
| 315. `CMS`: `clearCache()`/`clearUrlCache()` ignorieren `scopeCache` | *** | *** | 9 | +30 |
| 316. `ai`: Sleep-Races | *** | *** | 9 | +50 |
| 318. `ai.web`: Cache-Dateien bleiben liegen | *** | *** | 9 | +35 |
| 325. `fin.accounting.export`: GuV-Salden | *** | *** | 9 | +20 |
| 327. `ai`: `turn.ts` Cancel-Queue & `discover` Chunk-Limit | *** | *** | 9 | +30 |
| 334. `#freeze()`: Extra-Inserts ohne Transaktion → doppelte Zustellkosten | *** | *** | 9 | +10 |
| 336. `allocate()` ohne Transaktion — halbe Zuordnungen als Dauerzustand | *** | *** | 9 | +5 |
| 343. Weitere Korrektheits-Bugs in CMS-Modulen | *** | *** | 9 | +80 |
| 187. `initLog`-Dedup ist nicht race-frei | **** | **** | 8 | +120 |
| 286. Was `find_tools` findet, zählt nicht als `known` | ** | ** | 8 | +10 |
| 291. Newsletter-Platzhalter sperrt das OAuth-Login derselben Adresse | ** | ** | 8 | +5 |
| 290. CMS-Suche schneidet vor dem Rechte-Filter ab | ** | *** | 6 | +20 |
| 321. `system.api`: async `access()` | ** | *** | 6 | +60 |
| 328. Weitere Nebenfunde in Core, CMS & IoT | ** | *** | 6 | +80 |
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

- **Währung:** [fin.invoice/mod.ts#L456](../../fin/fin.invoice/mod.ts#L456) `allocate()` prüft die Währung nicht, 100 EUR begleichen 100 CHF. Zu entscheiden: Zahlung ablehnen oder unverteilt lassen.
- **MWST:** [fin.accounting.ch/mod.ts#L65-L72](../../fin/fin.accounting.ch/mod.ts#L65-L72) zählt unversteuerte `vatInput`-Ausgleiche in die Vorsteuer.
- **TOCTOU:** [fin.bank/mod.ts#L71-L89](../../fin/fin.bank/mod.ts#L71-L89) (doppelte Zahlung) & [fin.payment/mod.ts#L176-L189](../../fin/fin.payment/mod.ts#L176-L189) (doppelter Refund); Muster dagegen: [ideas.md](ideas.md) #30.
  Ebenso [fin.payment.credit/mod.ts#L25-L30](../../fin/fin.payment.credit/mod.ts#L25-L30): vier gleichzeitige Abzüge von 600 bei 1000 Guthaben gelingen alle, der Stand ist danach −1400 (nachgestellt auf Postgres 16 und MariaDB 13; SQLite reiht Transaktionen ein). Die Summe wird gelesen, ohne etwas zu sperren. Und [fin.invoice/lib/number.ts#L8-L9](../../fin/fin.invoice/lib/number.ts#L8-L9): Werden die beiden ersten Rechnungen eines Jahres gleichzeitig ausgestellt, scheitert eine am doppelten Zähler; ein zweiter Versuch gelingt. MariaDB (`innodb_snapshot_isolation`, seit 11.6.2 eingeschaltet) lehnt gleichzeitiges Ausstellen auch sonst mit „Record has changed since last read“ ab. Die Nummern bleiben lückenlos, aber niemand wiederholt den Versuch.
- **Sonstiges:** [fin.accounting/mod.ts#L182](../../fin/fin.accounting/mod.ts#L182) `reopen()`: Ein Jahr ohne Buchungen schliesst ohne Abschlusseintrag; `reopen()` findet deshalb den Abschluss davor nicht richtig und öffnet mehr als ein Jahr. Zudem setzt es `closedUntil` zurück, bevor die Rückbuchung gelungen ist.

### 305. `shop`: Stock/Rent-Lücken & Storno

- **Stock & Storno:** [cms.shop.stock/plugin.ts#L33-L56](../../shop/cms.shop.stock/plugin.ts#L33-L56) (Oversell-Race).
- **Miete & Gutscheine:** [cms.shop.rent/plugin.ts#L60-L61](../../shop/cms.shop.rent/plugin.ts#L60-L61) (ohne `data.rent` entfällt die Verfügbarkeitsprüfung), [cms.cont.shop.rent/plugin.ts#L23-L24](../../shop/cms.cont.shop.rent/plugin.ts#L23-L24) (DST-Verschiebung); [cms.shop.coupon](../../shop/cms.shop.coupon/plugin.ts) (Prozent-Gutschein vergleicht mit umgerechnetem statt fixem Währungspreis), Double-Spend: [security.md](security.md) #332.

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

Qino migriert Module immer mit `migrate(patch: true)` ([ModuleManager.ts#L385](../../module/core/lib/ModuleManager.ts#L385)). In `item.js` wird im `ALTER`-Pfad `required` zu `NOT NULL` ohne Default-Synthese ([pg/to-db.js#L154](../../../../nuxodin/item.js/tools/schema/db/pg/to-db.js#L154)). Ein neues `required`-Feld ohne `default` auf einer nicht-leeren Postgres-Tabelle bricht jeden weiteren Boot. Vorschlag (in `item.js`): `ADD COLUMN … NOT NULL DEFAULT <neutral>` + `DROP DEFAULT`, oder `required` nur applikativ erzwingen.

### 333. `fin.payment.create()`: TOCTOU erzeugt zwei QR-Rechnungen pro Doppelklick

`waiting`-SELECT und INSERT sind zwei Statements ([fin.payment/mod.ts#L105-L115](../../fin/fin.payment/mod.ts#L105-L115)). Zwei gleichzeitige Zahlstarts erzeugen zwei `pending`-Zahlungen mit gleicher Referenz. Vorschlag: Partial-Unique-Index über `ref+provider+method` (Schemaänderung → Rückfrage) oder Transaktion mit `ON CONFLICT`.

### 342. `sandbox`: Handle-Leak bei Init-Fehler

[sandbox/lib/quickjs.ts](../../module/sandbox/lib/quickjs.ts#L123): scheitert der Start mittendrin, werden Runtime und Handles nicht freigegeben.

### 258. App-Lifecycle bei Re-Init und Shutdown unvollständig

- `App.init()` hat keinen Schutz gegen Mehrfachaufruf ([App.ts](../../module/core/lib/App.ts#L113)).
- Fehler beim Laden der Locales werden nur geloggt und verhindern den Link nicht ([ModuleManager.ts](../../module/core/lib/ModuleManager.ts#L402)).
- `Symbol.asyncDispose` schliesst nur die Datenbank ([App.ts](../../module/core/lib/App.ts#L120)). Es fehlt ein Shutdown für Modul-Signale, Timer und Hintergrund-Writes (`Session.touch()`, `initLog`, Sprach-Write: [SessionManager.ts](../../module/core/lib/SessionManager.ts#L50), [init.ts](../../module/core/lib/ctx/init.ts#L57), [LangManager.ts](../../module/core/lib/LangManager.ts#L141)). Fire-and-forget bleibt, aber beim Shutdown/Test-Ende braucht es ein Warten auf offene Writes (früher Issue 189). Im Betrieb trifft es den Webbaukasten: Legt der [Pool](../../ops/sites/lib/Pool.ts#L261) eine eben noch besuchte Site schlafen (mehr als `awake` Sites, Sperren, Packen), gehen Session-Writes der letzten 50 ms verloren. Wer eine App nur schliesst, ohne ihre Module zu entlinken (der Pool tut es), dem meldet [error_report](../../module/error_report/plugin.ts#L147) Konsolenfehler weiter an die geschlossene App.

Vorschlag: Lifecycle und Fehlerverhalten für Locales festlegen; beim Shutdown Module abbrechen und Hintergrundarbeit vor dem DB-Close abschliessen.

### 315. `CMS`: `clearCache()`/`clearUrlCache()` ignorieren `scopeCache`

[CMS.ts#L53-L58](../../module/cms/lib/CMS.ts#L53-L58)

### 316. `ai`: Sleep-Races

[ai.agent.sleep/lib/sleep.ts](../../module/ai.agent.sleep/lib/sleep.ts): Zwei gleichzeitige `apply()` (Backend) wenden denselben Plan doppelt an. Stirbt der Prozess beim Abgeben des Merge, bleibt `stage` auf `merge`.

### 318. `ai.web`: Cache-Dateien bleiben liegen

[ai.web/readers/fetch.ts#L40-L49](../../module/ai.web/readers/fetch.ts#L40-L49): Jede gelesene Seite lässt zwei Cache-Dateien (`tf_*` und `.mime`) liegen, weil der Quellpfad zufällig ist.

### 325. `fin.accounting.export`: GuV-Salden

[cms.backend.fin.accounting.export/lib/export.ts#L63-L65](../../fin/cms.backend.fin.accounting.export/lib/export.ts#L63-L65): Der Accounting-Export leert geschlossene GuV-Salden.

### 327. `ai`: `turn.ts` Cancel-Queue & `discover` Chunk-Limit

[ai.agent/lib/turn.ts#L30-L89](../../module/ai.agent/lib/turn.ts#L30-L89) (Cancel gibt Session-Queue vor Cleanup-Writes frei), [ai.discover/lib/discover.ts#L101-L105](../../module/ai.discover/lib/discover.ts#L101-L105) (Chunk-Level-`limit: every.length` schneidet Multi-Chunk-Einträge ab).

### 334. `#freeze()`: Extra-Inserts ohne Transaktion → doppelte Zustellkosten

[cms.shop/lib/rows.ts#L540-L563](../../shop/cms.shop/lib/rows.ts#L540-L563): Extra-Zeilen werden sofort per `insert` geschrieben, der Bestellstatus erst im späteren `db.flush()`. Bei Absturz dazwischen fügt ein erneutes `place()` die Extras (z. B. Zustellkosten) doppelt ein. Vorschlag: in dieselbe Transaktion ziehen.

### 336. `allocate()` ohne Transaktion — halbe Zuordnungen als Dauerzustand

[fin.invoice/mod.ts#L458-L492](../../fin/fin.invoice/mod.ts#L458-L492): `DELETE FROM invoice_settlement`, Einfügungen und `settle()` inkl. `finalize()`-Netzwerkaufrufen laufen ohne `db.transaction`. Ein Fehler in der Mitte hinterlässt halbe Zuordnungen. Vorschlag: DB-Teil in `db.transaction`, Netzwerk danach.

### 343. Weitere Korrektheits-Bugs in CMS-Modulen

[cms.templateParser/render.ts#L95](../../module/cms.templateParser/render.ts#L95) (`{{...}}` in Seitentiteln), [cms.cont.booking/nodeApi.ts#L16-L17](../../module/cms.cont.booking/nodeApi.ts#L16-L17) (500 bei ungültiger Zeit), [cms.cont.form.fields/plugin.ts#L82](../../module/cms.cont.form.fields/plugin.ts#L82) (`NaN` → `null`).

### 187. `initLog`-Dedup ist nicht race-frei

Die Log-Tabellen für URL und User-Agent werden per `SELECT` + `INSERT` ohne Unique-Constraint befüllt ([init.ts](../../module/core/lib/ctx/init.ts#L74), [dbschema.json](../../module/core/dbschema.json#L194), [dbschema.json](../../module/core/dbschema.json#L211)). Parallel entstehen dort weiterhin Duplikate (`log_ip` hat inzwischen `unique` + `.catch(find)` in [log_dict.test.ts](../../module/core/tests/log_dict.test.ts)).

Vorschlag: Unique-Index auf die Dedup-Spalten und ein dialektfähiges Upsert/Insert-Ignore mit `id`-Rückgabe.

### 286. Was `find_tools` findet, zählt nicht als `known`

Ein Tool, das der Agent mit `find_tools` gefunden hat ([tools.ts](../../module/ai.agent/lib/tools.ts#L42)), steht danach in seinem Kontext, zählt aber nicht als `known` ([context.ts](../../module/ai.agent/lib/context.ts#L49)). Recall schlägt es deshalb nochmals vor, und im Backend fehlt es unter `known`. Dasselbe gilt für `aiDiscover_tools_get`, falls der Agent das hat; aufrufen kann er Gefundenes aber nur, wenn es eines seiner Tools ist (`call_tool`).

Vorschlag: Das Ergebnis von `find_tools` vermerkt die Treffer als `known`, wie die Notizen.

### 291. Newsletter-Platzhalter sperrt das OAuth-Login derselben Adresse

Ein Newsletter-Abo legt einen inaktiven User mit verifizierter E-Mail an ([plugin.ts](../../module/cms.cont.newsletter/plugin.ts#L41)). Meldet sich dieselbe Person später per OAuth an, findet `contactOwner` den Platzhalter ([plugin.ts](../../module/auth.oauth/plugin.ts#L94)), `login()` lehnt den inaktiven User ab: „oauth login denied" statt eines Kontos, auch mit `auto_create`. Der Passwort-Reset schickt aus demselben Grund keinen Link.

Zu entscheiden: darf ein Login über einen Provider einen Platzhalter ohne Passwort aktivieren? Gruppen sind allgemein (Newsletter ist eine), der Platzhalter ist also ein echter User.

### 290. CMS-Suche schneidet vor dem Rechte-Filter ab

`cms.cont.search` holt Titel und Texte mit `LIMIT 100` bzw. `200` und filtert erst danach nach `searchable`, Leserecht und `startPage` ([plugin.ts](../../module/cms.cont.search/plugin.ts#L78)). Auf einer grossen Site findet eine Suche in einem Bereich (oder als User mit wenig Rechten) so womöglich nichts, obwohl es Treffer gibt.

Vorschlag: `searchable` und den Teilbaum von `startPage` schon im SQL einschränken; das Leserecht bleibt nachgelagert.

### 321. `system.api`: async `access()`

[system.api/plugin.ts#L34](../../module/cms.backend.system.api/plugin.ts#L34) wartet nicht auf ein asynchrones `access()` und zeigt es als erlaubt. Der Typ lässt es zu, im Bestand nutzt es niemand.

### 328. Weitere Nebenfunde in Core, CMS & IoT

[contacts.ts#L73-L83](../../module/core/lib/contacts.ts#L73-L83) (`addContact` TOCTOU), [ddConts.js#L25-L38](../../module/cms.frontend/pub/inline/ddConts.js#L25-L38) (Drag-Drop), [cms.cont.table/widget.js#L42-L44](../../module/cms.cont.table/pub/widget.js#L42-L44) (Neuladen kann vor dem Speichern lesen), [iot.virtual/plugin.ts#L12-L27](../../iot/iot.virtual/plugin.ts#L12-L27) (deaktivierte Provider), [cms.cont.redirect/plugin.ts#L87](../../module/cms.cont.redirect/plugin.ts#L87) (`u2-alert` ohne `u2.assets()`).

### Kleine Funde beim Durchgang vom 23.12.2026

- [SEO Insights](../../module/cms.backend.cms.seo.insights/insights.ts#L253): `uniqueClients` summiert die Clients je Adresse, wer mehrere Seiten besucht, zählt mehrfach. Der Wert wird im Panel nicht angezeigt, die API gibt ihn aus.
- [browserCheck.js](../../module/cms.frontend/pub/js/browserCheck.js#L18): Safari ist als `beta` markiert und wird immer übersprungen. Icon, Link und die Prüfung auf `Mac` wirken deshalb nie, auf dem Mac werden nur Chrome und Firefox vorgeschlagen.
- Zahlen in fester Sprache (`de-CH`) statt der des Betrachters: [requests](../../module/cms.backend.superuser.requests/plugin.ts#L21), [requests.log](../../module/cms.backend.superuser.requests.log/plugin.ts#L227).
- Rund 1100 `t`-Texte haben in keiner `locale/de.json` eine Übersetzung (statisch gezählt, einige Fehltreffer). Kundschaft sieht davon z. B. [auth.webauthn](../../module/auth.webauthn/pub/stepup.js#L9), [Login](../../module/cms.cont.login.password/plugin.ts#L42), [oauth_server](../../module/oauth_server/lib/view.ts#L15), [Telegram](../../module/messaging.telegram/lib/webhook.ts#L54). Am meisten fehlt im Backend: `ai`, `iot`, `ai.agents`, `hosting.backup`.
- Seiten mit `u2-alert`, Lightbox oder Kalender holen deren Icons im Browser direkt von jsdelivr, an `uncdn` vorbei: u2 setzt dort `--u2-ico-dir-material` ([ico.css](../../../../u2/el/ico/ico.css#L3)). Betrifft auch Besucher (`cms.cont.gallery.masonry`), und die CSP meldet es als `connect-src` (bisher nur Report-only). Ebenso highlight.js von `u2-code` in `cms.cont.wp.code` (`script-src`, `style-src`).
- [hosting.backup](../../ops/cms.backend.hosting.backup/host/helper.ts#L901): „Save & initialize“ schreibt Ziel und Passwort, bevor das Ziel geprüft ist. Schlägt die Prüfung fehl, läuft die tägliche Sicherung ab dann mit der falschen Einstellung.
- [hosting.backup](../../ops/cms.backend.hosting.backup/host/helper.ts#L785): Startet das Projekt nach dem Wiederherstellen nicht, verschluckt `restore` den Fehler und meldet Erfolg.
- [hosting.backup](../../ops/cms.backend.hosting.backup/pub/main.js#L144-L163): Die Aufbewahrung lässt sich nicht allein ändern. Das Formular schickt immer das ganze Ziel mit, und [configure](../../ops/cms.backend.hosting.backup/host/helper.ts#L870) verlangt dafür erneut OAuth-Token, FTP-Benutzer oder Repository-URL.

### 345. `wp`-Module: Redirects/Media/Shop/Workflow/SEO

- [cms.cont.wp.blog](../../wp/cms.cont.wp.blog/plugin.ts#L246): Die Lesezeit rechnet nur mit Titel und Kurzbeschreibung, zeigt also praktisch immer „1 min“.
- [wp_redirects](../../wp/cms.backend.cms.wp_redirects/plugin.ts#L45): Das Übernehmen eines 404-Eintrags steht in beiden Modulen.
- Für Weiterleitungen pflegen [Backend](../../wp/cms.backend.cms.wp_redirects/plugin.ts#L28) und [Regelprüfung](../../wp/wp.redirects/plugin.ts#L15) dieselben fünf erlaubten Statuscodes getrennt. Bei Abweichungen wird still auf 301 zurückgefallen.
- [wp.redirects/plugin.ts#L109-L124](../../wp/wp.redirects/plugin.ts#L109-L124) (Hintergrund-404-Writes ausserhalb `db.unit()`), [wp.reactions#L43-L45](../../wp/cms.cont.wp.reactions/plugin.ts#L43-L45) (TOCTOU).
- **Textspalten haben auf MySQL keinen Vorgabewert**: item.js lässt ihn dort absichtlich weg, `default` im `dbschema.json` wirkt also nur auf SQLite/Postgres; ist die Spalte zugleich `required`, scheitert ein `insert` ohne sie. Die Tests laufen nur auf SQLite und zeigen so etwas nicht.
- **Pflichtfeld mit `null` scheitert auf Postgres beim zweiten Start**: `tools/schema/db/pg/to-db.js#L95` in `item.js` beachtet beim `ALTER` nur `required`, nicht den Typ `["number", "null"]` (beim `CREATE` tut es `to-field.js#L38`). Jeder Abgleich setzt die Spalte auf `NOT NULL` und bricht ab, sobald eine Zeile `null` enthält. Betroffen: `value`/`time` in [iot](../../iot/iot/dbschema.json) und `value` in [iot.record](../../iot/iot.record/dbschema.json). Lösung in item.js: Felder mit `null` im Typ in `tableData()` nicht als Pflicht zählen.
- **`ai.embed`: Verklemmung auf MariaDB beim gleichzeitigen Neuanlegen**: [mod.ts#L84](../../module/ai.embed/mod.ts#L84) löscht vor jedem `INSERT`, auch wenn zum Schlüssel noch nichts da ist. Das `DELETE` auf leere Schlüssel sperrt den Zwischenraum, zwei gleichzeitige `index()` blockieren sich, und eines bricht mit „Deadlock found“ ab; dieser Text bleibt ohne Vektor (nachgestellt mit den Tests von `ai.agent` auf MariaDB 13). Möglich: das `DELETE` weglassen, wenn `old` leer ist, und einen doppelten Schlüssel abfangen, oder die Transaktion einmal wiederholen.
- **`webapp` Head-Cache ist ein einzelner Eintrag ohne Sprache/Multi-Host**: [plugin.ts#L49-L58](../../module/webapp/plugin.ts#L49-L58) hält nur ein einzelnes `cached` (kein `Map` nach Host/Sprache); auf Multi-Host-Sites überschreibt jeder Hostwechsel den Cache, bei sprachabhängigem `webapp:manifest` kann `apple-mobile-web-app-title` kurz die falsche Sprache zeigen.
- **`cms.seo`: Share-Bild-Tausch aktualisiert die Vorschau nicht**: [init.mjs#L33](../../module/cms.seo/pub/init.mjs#L33) kehrt nach `cms.replaceFile(id, 'share')` ohne Reload zurück.
- **`cms.cont.my.tasks`: `box.setHTML()` ohne Fallback**: [my.tasks/pub/main.js#L206](../../task/cms.cont.my.tasks/pub/main.js#L206), [tasks.focus/pub/main.js#L27](../../task/cms.cont.my.tasks.focus/pub/main.js#L27) und [tasks.recent/pub/main.js#L23](../../task/cms.cont.my.tasks.recent/pub/main.js#L23) werfen in Browsern ohne Sanitizer API.
- **`wp`-Kleinigkeiten**: [wp.media/mod.ts#L6](../../wp/wp.media/mod.ts#L6) (leeres `sql.join` ohne Child-FKs), [cms.cont.wp.acf/plugin.ts#L200](../../wp/cms.cont.wp.acf/plugin.ts#L200) (kein einzelnes Root-Element bei `!groups.length`), ebenso [author#L19,L25](../../wp/cms.cont.wp.author/plugin.ts#L19), [code#L18](../../wp/cms.cont.wp.code/plugin.ts#L18) und [reusable#L101](../../wp/cms.cont.wp.reusable/plugin.ts#L101), wenn es nichts zu zeigen gibt.
- **fal wartet ohne Ende**: [fal.ts#L62](../../module/ai/lib/fal.ts#L62) fragt die Warteschlange jede Sekunde, bis sie fertig meldet. Das Zeitlimit des Anbieters gilt pro Abfrage: Bleibt ein Auftrag auf `IN_QUEUE`, endet der Aufruf nur, wenn der Aufrufer ein `signal` mitgibt.
- **`ai.chatgpt`: `disconnect` blockiert bei fehlgeschlagenem Remote-`revoke()`**: [plugin.ts#L97](../../module/ai.chatgpt/plugin.ts#L97) — `remove()` läuft nie, wenn OpenAI-Revoke fehlschlägt.
- **`locale.country`: Seed enthält noch das aufgelöste `AN`; Länder ohne Währung** (`BQ`, `CW`, `SX`, `SS`, `GS`, `SH`, …): [data.ts](../../module/locale.country/lib/data.ts).
- **[cms.cont.wp.reactions](../../wp/cms.cont.wp.reactions/plugin.ts#L25-L40)**: unbegrenzte Inkremente ohne Session.
- **PHP-Migration** · [migrateL1.ts](../../meta/migrate_from_php/migrateL1.ts#L109-L115) prüft erzeugte Aliase nicht auf Kollisionen. Aus `s_1, id, id` wird `s_1, id, s_1`. Damit kann das letzte Feld [die Einstellungen des ersten überschreiben](../../meta/migrate_from_php/migrateL1.ts#L130). Vor einer Änderung die Aliasvergabe mit der PHP-Version abgleichen.
- **`meta/migrate_*`**: [migrateL1.ts#L131-L134](../../meta/migrate_from_php/migrateL1.ts#L131-L134) wendet `usr`-Spaltenumbenennungen global auf `ref_label`/`ref_where` aller Tabellen an; mehrere CLI-Skripte ([import.ts#L231-L237](../../meta/migrate_from_php/accounting/import.ts#L231-L237) u. a.) nutzen Deno-only-Globals statt Node/Bun-kompatibler APIs.
- **SQLite: ein fremder Zugriff lässt Schreibzugriffe sofort scheitern**: [SqliteDriver](../../module/core/lib/db/SqliteDriver.ts#L44) setzt kein `busy_timeout`. Schliesst ein anderes Programm (Kontrollabfrage, Backup) gerade seine Verbindung, enden Inserts für `sess`, `client` und Fehlerberichte mit `database is locked`. Auf s4 bei `projects/zuschlagen.ch` am 24.12.2026 57-mal, zeitgleich mit lesenden Abfragen von aussen; bei schwups.ch 12-mal in sieben Tagen (Ursache dort ungeprüft). Idee: `PRAGMA busy_timeout` von wenigen hundert Millisekunden; es blockiert den Prozess nur im Konfliktfall.
- **Abgestürzter Baustein ergibt eine leere Seite mit Status 200**: [Node.ts#L240](../../module/cms/lib/Node.ts#L240) ersetzt ihn für Besucher durch `<div></div>`. Ist es der Hauptinhalt, sieht der Besucher nichts, Suchmaschinen nehmen die leere Seite auf, und Überwachungen melden «in Ordnung». Aufgefallen in `projects/zuschlagen.ch` (Detailseite, vergessener Import). Denkbar: bei Fehlern im Inhalt der aufgerufenen Seite Status 500 setzen und einen kurzen Satz zeigen.
- **`core/lib/api`: `validatePart()` verliert Felder bei Schemas ohne `.shape`**: [invoke.ts#L18](../../module/core/lib/api/invoke.ts#L18) läuft über `shapeOf(schema)`, `s.record()`/`s.any()` als ganzes `input` wird so zu `{}`.
- **`core/pub/js/ApiClient.js`: Listener-Exceptions in `on()`/`#emit("complete")` werden als Request-Fehler behandelt** — [ApiClient.js#L97](../../module/core/pub/js/ApiClient.js#L97) läuft vor `.catch(...)`, kann dadurch `this.recover` triggern und ein `"error"`-Event feuern.
- **`cms.video_editor`: Vignette im 2D-Fallback über die ganze Stage**: [compositor.mjs#L124](../../module/cms.video_editor/pub/compositor.mjs#L124) ruft `drawVignette()` nach `ctx.restore()` auf.
- **`cms.embed/plugin.ts`: `limit <= 0` liefert 1 Treffer statt 0** — [plugin.ts#L29](../../module/cms.embed/plugin.ts#L29): `Math.min(limit ?? 20, 50)` hat keine Untergrenze (`minimum: 1` fehlt im Schema).
- **`cms.backend.superuser.db.query/lib/ai.ts`: MariaDB-only `SET STATEMENT` bei `dialect === "mysql"`** — [ai.ts#L21](../../module/cms.backend.superuser.db.query/lib/ai.ts#L21) schlägt auf MySQL fehl; die `TRY`-Regex lehnt zudem führende SQL-Kommentare ab.
- **`iot`-Kleinigkeiten**: [iot/mod.ts#L203](../../iot/iot/mod.ts#L203) (`reported()` ohne gemeinsamen Timestamp → doppelte Timestamps in `iot.record`), [iot/mod.ts#L138](../../iot/iot/mod.ts#L138) (`used()` prüft `iot_virtual` nicht), [cms.backend.iot/pub/main.js](../../iot/cms.backend.iot/pub/main.js) (schliesst Modal auch bei `{ ok: false }`).
- **`wp`-Kleinigkeiten**: [wp.adminbar/pub/bar.js#L76](../../wp/wp.adminbar/pub/bar.js#L76) (SEO Audit landet im `+ New`-Dropdown), [wp.comments/mod.ts#L25](../../wp/wp.comments/mod.ts#L25) (`parentId` nicht gegen `pageId`/Existenz geprüft).
- **`core/lib/api`: `invoke()` deutet flache Params namens `input`/`query` als Split-Envelope** — [invoke.ts#L76](../../module/core/lib/api/invoke.ts#L76) prüft `"input" in rawParams || "query" in rawParams`, sodass direkte Aufrufe mit einem Feld `input` oder `query` (z. B. `{ query: "foo" }`) über `asParams()` still geleert werden.
- **`gifGuard`: erkennt animierte GIFs nie, weil `magick.identify()` `[0]` erzwingt** — [gifGuard.ts#L15](../../module/core/lib/transform/transformers/gifGuard.ts#L15) fragt `%n` über `magick.identify()` ab, aber [magick.ts#L88](../../module/core/lib/transform/magick.ts#L88) hängt immer `[0]` an den Pfad, sodass `%n` stets `"1"` liefert und `ctx.meta.animated` nie gesetzt wird.
- **`superuser.module.git`: `reposOf()` verschluckt verschachtelte Git-Repos** — [git.ts#L67](../../module/cms.backend.superuser.module.git/lib/git.ts#L67) überspringt `git rev-parse --show-toplevel`, sobald `dir.startsWith(root)` auf ein übergeordnetes Repo passt, sodass Submodule oder Modul-Repos im App-Repo nicht getrennt erscheinen.
- **`cms.cont.my.*`: `<u2-fields>` ohne `el/fields`-Assets gerendert** — [my.address/plugin.ts#L15](../../module/cms.cont.my.address/plugin.ts#L15) sowie `my.emails`, `my.password`, `my.phones` und `my.profile` rendern `<u2-fields>` mit blossen Textlabels, ohne `el/fields/fields.js`/`.css` in `u2.assets()` anzumelden.
- **`cms.versions`: `AUTO_INCREMENT`-Sync-Listener in `initSpaces` ist toter Code** — [Spaces.ts#L82](../../module/cms.versions/lib/Spaces.ts#L82) prüft `e.table.autoIncrement` auf `_vers_*`-Tabellen, aber `shadowSchema()` in [Vers.ts#L77](../../module/cms.versions/lib/Vers.ts#L77) entfernt `x-autoincrement` von allen `_vers_*`-Tabellen.
- **`cms.shop.rent`: Kalender nutzt expliziten Superuser-Check & uneinheitliche Zugriffsschwelle** — [calendar.ts#L15-L16](../../shop/cms.shop.rent/calendar.ts#L15-L16) berechnet `all = ctx.user?.superuser || access > 1`, während `url` bereits ab `access >= 1` (dem Modulrecht von `cms.backend.shop.orders`) gesetzt wird.
- **`ai.chatgpt`: ungesichertes Read-Modify-Write auf `user-${user}.json`** — [account.ts#L62-L66](../../module/ai.chatgpt/lib/account.ts#L62-L66): parallele `update()`-Aufrufe (z. B. Token-Refresh in `active()` neben `store()`/`select()`/`remove()`) können sich gegenseitig überschreiben und rotierte Refresh-Tokens verlieren.
- **`cms.backend.superuser.db.merge`: zusammengesetzte nicht-primäre `UNIQUE`-Indizes übersehen** — [merge.ts#L43-L49](../../module/cms.backend.superuser.db.merge/lib/merge.ts#L43-L49): `uniqueKeys()` prüft nur Einzelspalten-`UNI` und `primaries`; bei mehrspaltigen `UNIQUE`-Indizes auf Kindtabellen scheitert `merge()` mit Constraint-Fehler statt Duplikate zu droppen.
- **`DbTable`: `onParentDelete: "setnull"` umgeht Row-Invalidierung und Update-Events** — [DbTable.ts#L246-L250](../../module/core/lib/db/DbTable.ts#L246-L250) führt ein rohes `this.#db.exec UPDATE` aus statt `field.table.update()`/`invalidate()`, sodass gecachte `DbRow`-Instanzen veraltet bleiben und `table:update-*` nicht feuern.
- **`cms.video_editor`: WebM-Export ins CMS behält ursprüngliche `.mp4`-Endung** — [editor.mjs#L502](../../module/cms.video_editor/pub/editor.mjs#L502) lädt unter `info.name` hoch und [plugin.ts#L118](../../module/cms.video_editor/plugin.ts#L118) erzwingt `dbFile.name`, sodass ein als WebM exportiertes MP4 unter `.mp4` mit WebM-Bytes gespeichert wird.
- **`messaging`: Markdown-Link-Umschreibung ersetzt identische URLs auch in Codeblöcken** — [links.ts#L60,L144-L148](../../module/messaging/lib/links.ts#L60): `fromMarkdown()` überspringt Codeblöcke, aber `trade()` läuft mit `replaceAll()` über den gesamten Markdown-Text und kürzt dieselbe URL auch in Codeblöcken.
- **`wp.consent`: Seiten nur mit `[data-wp-consent-open]` laden `consent.js` nie**: [plugin.ts#L23](../../wp/wp.consent/plugin.ts#L23). Ein Link im Footer brächte sonst das Banner auf jede Seite.
- **Die CMS-Suche kann die ganze Gruppe «Inhalte» trotz passender Texte ausblenden.** [Seitentitel haben Vorrang](../../module/cms.frontend.search/search.ts#L79) im [dokumentierten Limit von 500 Kandidaten](../../module/cms.frontend.search/README.md#L27). Reproduziert in SQLite als Superuser mit einem passenden Textblock je Seite und demselben Suchwort in jedem Seitentitel. Bei 480 Seiten zeigt das [Widget](../../module/cms.frontend.search/pub/widget.js#L54) 20 Inhalte, bei 499 nur einen und ab 500 fehlt die Gruppe ganz. Ein Hinweis auf die abgeschnittene Gruppe fehlt.
- **SQLite: `syncAutoIncrement()` wirkt auf eine leere Tabelle nicht.** [SqliteDriver](../../module/core/lib/db/SqliteDriver.ts#L149) ändert nur eine vorhandene Zeile in `sqlite_sequence`; die entsteht erst mit dem ersten Eintrag. Beim [Rechnungsimport](../../meta/migrate_from_php/accounting/import.ts#L102) bekommt die erste PHP-Rechnung (2) so die ID 1, ihre Nummer stimmt.
- **78 von 125 Backend-Modulen lassen beim Deinstallieren ihre Seite stehen.** Sie legen sie mit `backend.install()` an, exportieren aber kein `uninstall`, z.B. [cms.backend.users](../../module/cms.backend.users/plugin.ts#L11) (anders [cms.backend.groups](../../module/cms.backend.groups/plugin.ts#L16)). Zurück bleibt eine Seite mit fehlendem Modul, und in der [Modulliste](../../module/cms.backend.superuser.module/stores.ts#L174) fehlt ihnen der Knopf «Reset».
- **Ein Block wird bei Ctrl+Ziehen schon ab der ersten Mausbewegung kopiert.** [inline.js](../../module/cms.frontend/pub/inline/inline.js#L200) prüft die Schwelle von 6 px nur beim Verschieben; ein Ctrl+Klick mit leichtem Zittern legt eine Kopie an. Aus dem Code gelesen, nicht ausprobiert.
- **Fehlende Übersetzungen in sonst vollständigen `locale`-Dateien**: `cms.cont.table` („First row is a header“, „as CSV“) in 17 Sprachen, `fin/fin` („CSS of the document“) in en, fr, it, pl, zh, `core` je nach Sprache 23–38 Texte.
- **Papierkorb nach dem letzten Löschen** – [main.js](../../module/cms.cont.trash/pub/main.js#L24) entfernt die letzte Karte, lässt aber „Empty trash“ aktiv. Erst beim Neuladen erscheint [die Leermeldung](../../module/cms.cont.trash/plugin.ts#L47).
- **Hosting-Prüfung ohne Bun** – [audit.ts](../../ops/cms.backend.hosting/host/audit.ts#L21) bildet ohne passenden Dateinamen den Pfad `/usr/local/bin/undefined`. Bei Projekten mit `bun.lock` meldet die Prüfung dann pro Projekt einen Programmfehler. Ein klarer Hinweis auf die fehlende Bun-Installation wäre hilfreicher.
- **Geerbte Schlüssel bei `isEmptyObject`** – [util.ts](../../module/core/lib/util.ts#L80) zählt mit `for…in` auch aufzählbare Eigenschaften des Prototyps. Bei `Object.create({ a: 1 })` liefert die Funktion `false`, obwohl `Object.keys` leer ist. Der Vergleich im Kommentar lässt diesen Unterschied offen.
- **Fehlerhafte RDAP-Antwort bricht die vertiefte Domainprüfung ab.** [registrar()](../../ops/cms.backend.domain_monitor/lib/rdap.ts#L9-L14) wirft bei `vcardArray: ["vcard", [null]]` für den Registrar einen Fehler. Damit scheitert auch [Promise.all](../../ops/cms.backend.domain_monitor/lib/check.ts#L310-L315) für die übrigen Prüfungen. Lokal mit simulierter Antwort reproduziert.
- **Ein dritter Schreibvorgang kann den zweiten Session-Wert löschen.** Bei einer leeren [Session](../../module/core/lib/SessionManager.ts#L35) nacheinander `await s.data.a(1)` und `await s.data.b(2)` ausführen. In SQLite steht `{"a":1,"b":2}`, aber `s.data.b()` liefert `undefined`. Nach `await s.data.c(3)` steht in der Datenbank nur noch `{"a":1,"c":3}`. Mit Bun, Node und Deno reproduziert. Anders als bei #299 sind alle Schreibvorgänge abgeschlossen und es ist nur eine Session beteiligt.
- **DB-Wartung bietet vollständigen Index fälschlich zum Löschen an.** SQLite, reproduziert mit `a_part ON demo(v) WHERE id > 10` und `z_all ON demo(v)`. [indexIssues](../../module/cms.backend.superuser.db.cleanup/lib/indexes.ts#L37) wertet den Teilindex als gleichwertig und meldet `z_all` als löschbares Duplikat. Für Zeilen mit `id <= 10` fehlt danach der Index.
- **Datenbanksuche zeigt am Textende ein überflüssiges „…“.** Liegt der erste Treffer am Ende eines langen Werts, hängt [snippet()](../../module/cms.backend.superuser.db.search/render.ts#L88) auch dann „…“ an, wenn der Ausschnitt bereits das letzte Zeichen enthält.
- **Datenbanksuche überspringt kurze Suchwörter in MySQL-Volltextfeldern.** Bei „AI“ gilt die Spalte schon als [abgedeckt](../../module/cms.backend.superuser.db.search/lib/search.ts#L37), dann entfällt die [Suchbedingung](../../module/cms.backend.superuser.db.search/lib/search.ts#L80). Selbst bei kleinen Tabellen bleibt die Spalte damit ungesucht. Mit simulierten MySQL-Indexdaten nachvollzogen.
