# Feature-Ideen

## Architektur & Refactoring (aus Code-Reviews)

| Issue | Wichtigkeit | Aufwand | Punkte | Zeilen Code |
| --- | ---: | ---: | ---: | ---: |
| 294. API-Handler sind untypisiert | *** | *** | 9 | +60 |
| 293. `ctx.logId` als Promise erzwingt Sonderregeln in der Db | *** | **** | 6 | −30 |
| 295. Modul-Routen sind Pfadvergleiche ohne Router | ** | *** | 6 | +60 |
| 296. Core ist Kernel und Standardbibliothek zugleich | ** | **** | 4 | ±0 |
| 297. Db-Metadaten sprechen MySQL | ** | **** | 4 | +80 |
| 324. Duplikate in den CMS-Layouts | * | *** | 3 | −80 |
| — Kleine doppelte Einzeiler-Helfer bündeln (`short`, `bytes`, `selected`, `as422`, `str`) | * | * | 5 | −15 |

### 294. API-Handler sind untypisiert

`input`/`query` sind als Schema deklariert, `execute` bekommt trotzdem `Params` und destrukturiert meist mit `: any` ([types.ts](../../module/core/lib/api/types.ts#L19), [api.ts](../../module/core/api.ts)). Dazu ~152 `any` in `core/lib`, 147 Dateien in `qino/module` mit `deno-lint-ignore-file no-explicit-any`, und Modul-Events sind untypisiert ([AppEvents.ts](../../module/core/lib/AppEvents.ts#L75-L76), [DbEvents.ts](../../module/core/lib/db/DbEvents.ts)) — bisher mit der Begründung, JSR verbiete Declaration Merging.

Vorschlag: ein `verb({ input, query, execute })`-Helfer, der die Params aus den Schemas ableitet (`StandardSchema` liefert den Typ schon), und Declaration Merging bzw. modul-lokale typisierte Emitter für Modul-Events.

Unschoene Eventnamen (Konvention `bereich:ding-verb`, kebab-case; `-before`/`-after` fuer Zeitpunkte eines Ablaufs, Fakten ohne Suffix):
- `html-ready` → `html-render-before` ([App.ts](../../module/core/lib/App.ts))
- `respond` / `response-ready` → `response-before` / `response-send-before`
- `node:construct` → `node:load` ([Node.ts](../../module/cms/lib/Node.ts))
- `vers:createSpace` → `vers:space-create` ([Spaces.ts](../../module/cms.versions/lib/Spaces.ts))
- `currency:rates` → `currency:rates-update` ([rates.ts](../../module/locale.currency/lib/rates.ts))

### 293. `ctx.logId` als Promise erzwingt Sonderregeln in der Db

Jeder Insert/Update stempelt `log_id` und wartet dafür auf den Log-Insert des Requests ([plugin.ts](../../module/core/plugin.ts#L232), [init.ts](../../module/core/lib/ctx/init.ts#L96)). Daraus folgen `transaction:before` ([plugin.ts](../../module/core/plugin.ts#L236), [Db.ts](../../module/core/lib/db/Db.ts#L127)), `db.unit` ([Db.ts](../../module/core/lib/db/Db.ts#L141)) und die Regel, dass `*-after`-Hooks `logId` nicht awaiten dürfen. Auf SQLite belegt jeder Request für das Log eine Transaktion auf der einzigen Verbindung.

Vorschlag: Log-ID in der App vergeben (z.B. eindeutige ID statt Auto-Increment), dann ist sie synchron, und `transaction:before`/`unit` fallen weg. Ändert das Schema der Log-Tabellen (`log.id`, alle `log_id`-Spalten): Kompatibilität zum PHP-Schema prüfen. Hängt mit 187 zusammen.

### 295. Modul-Routen sind Pfadvergleiche ohne Router

Rund 20 Module hängen an `route` und vergleichen `ctx.req.appPath` selbst (z.B. [mcp](../../module/mcp/plugin.ts#L6), [telegram](../../module/messaging.telegram/plugin.ts#L27), [webauthn](../../module/auth.webauthn/plugin.ts#L59)); `api` und `dbFile` sind in [App.ts](../../module/core/lib/App.ts#L174) fest verdrahtet. Kollisionen zwischen Modulen fallen nicht auf, Routen lassen sich nicht auflisten — anders als beim api-Tree.

Vorschlag: deklarierte Routen pro Modul (Export wie `api` oder kleiner Praefix-Dispatcher `app.route(prefix, fn)` als `Map` ueber das erste Pfadsegment), Kollisionsprüfung beim Link wie `checkCollisions`. Jeder Request zahlt heute alle `route`-Listener; ein O(1)-Map-Lookup hält den Hotpath schnell und lässt `"route"` für Catch-alls wie das CMS frei (verwandt mit #7 und #191).

### 296. Core ist Kernel und Standardbibliothek zugleich

Neben `App`, `Db`, `Ctx` liegen ffmpeg, OCR, pandoc, xlsx, User-Agent-Parsing, Kontakte und Login-Faktoren im Core; [mod.ts](../../module/core/mod.ts) exportiert rund 120 Namen flach, [util.ts](../../module/core/lib/util.ts) ist ein Sammelbecken. Core kennt zudem u2: Import-Map und erweiterte CSP auf jeder HTML-Seite ([plugin.ts](../../module/core/plugin.ts#L161), dort selbst als „Open" markiert).

Vorschlag: Transform, Sheets und Kontakte als eigene Module bzw. Unterpfade (`qinojs/transform`), `util.ts` nach Themen teilen. Geschmacksfrage mit viel Umbau; nur zusammen mit dem npm-Paketschnitt angehen.

### 297. Db-Metadaten sprechen MySQL

`DbField` liest die Form von `SHOW FULL COLUMNS` (`Key === "PRI"`, `Extra === "auto_increment"`, [DbField.ts](../../module/core/lib/db/DbField.ts#L44)); SQLite und Postgres bauen das in ihren Treibern nach ([SqliteDriver.ts](../../module/core/lib/db/SqliteDriver.ts#L142)). `valueTransform` bindet fast alles als String ([DbField.ts](../../module/core/lib/db/DbField.ts#L47)). Typen kommen aus der DB, Beziehungen (`x-qg-parent`) aus dem JSON-Schema — zwei Quellen.

Vorschlag: neutrales Spaltenmodell (`{ name, type, nullable, primary, auto }`) aus dem Treiber, Typen und Beziehungen aus dem Schema; native Werte binden.

### 324. Duplikate in den CMS-Layouts

[cms.layout.houdini/api.ts#L1-L57](../../module/cms.layout.houdini/api.ts#L1-L57): `api.ts`, `codeFiles.ts` und `starter()` sind fast 1:1 zwischen `cms.layout.houdini`, `cms.layout.standard.2` und [cms.layout.wp.1](../../wp/cms.layout.wp.1/plugin.ts#L129) dupliziert. Dasselbe `starter()` steht auch in [studio.1](../../module/cms.layout.studio.1/plugin.ts#L73).

Auch [Deck](../../module/cms.layout.deck.1/plugin.ts#L38) und [Standard 1](../../module/cms.layout.standard.1/plugin.ts#L41) unterscheiden sich in `plugin.ts` nur beim Start-CSS und den Kommentaren. Selbst die Prüfung der Adminrechte für Editorlinks ist kopiert. Die Widgets sind [hier](../../module/cms.layout.deck.1/pub/widget.js#L1) und [hier](../../module/cms.layout.standard.1/pub/widget.js#L1) bytegleich. Zuerst die gemeinsame Zugriffsprüfung beim vorhandenen [moduleTemplate](../../module/cms.templateParser/moduleTemplate.ts#L14) bündeln. Das Start-CSS gehört weiterhin ins jeweilige Layout.

### Weitere Aufräumstellen

- **Rechnungen** · Bei fehlender Gegenpartei übernimmt der [Entwurf](../../fin/fin.invoice/mod.ts#L399) aus SQL-NULL ein leeres Objekt, aus JSON-`null` dagegen `undefined`. Die Anzeige liest das JSON erneut und bevorzugt [legalName](../../fin/cms.backend.fin.invoice/render.ts#L26), während die [Bankzuordnung](../../fin/cms.backend.fin.bank/render.ts#L174) nur `name` nutzt. Fehlende Daten beim Einlesen einheitlich behandeln. Vor einer Änderung der Anzeige klären, wo der Firmenname Vorrang hat.
- **Automatisches Speichern** · [Identity](../../module/cms.backend.config.identity/pub/main.js#L11) und [Webapp](../../module/cms.backend.config.webapp/pub/main.js#L41) verwalten je Feld denselben Timer, speichern bei `change` sofort und pflegen dieselbe Statusanzeige. Die gemeinsame Speicherlogik zusammenführen, Dateiupload, Checkbox-Werte und Vorschau getrennt lassen.

- **Uhrzeit der Datenbank** · [Core](../../module/core/healthChecks.ts#L195) (Hinweis ab 2 s) und [cms.backend.system](../../module/cms.backend.system/healthChecks.ts#L21) (Warnung ab 60 s) prüfen dasselbe, mit je eigenem Dialekt-SQL. Einen Check behalten.
- **Gleiche Helfer in Geschwistermodulen** · `isWritable()`/`writablePage()` in [Video-](../../module/cms.video_editor/lib/service.ts#L10) und [Bildeditor](../../module/cms.image_editor/lib/service.ts#L11), `claim()` in [messaging.sms](../../module/cms.backend.superuser.messaging.sms/render.ts#L131) und [messaging.email](../../module/cms.backend.superuser.messaging.email/render.ts#L288), `userName()` in [messaging.email](../../module/cms.backend.superuser.messaging.email/render.ts#L345) und [messaging](../../module/cms.backend.superuser.messaging/plugin.ts#L495), `match()` in [score](../../module/score/mod.ts#L56) und [ai.embed](../../module/ai.embed/mod.ts#L29).
- **Name einer Person** · „Vorname Nachname, sonst Benutzername“ steht rund 20-mal ausgeschrieben, mit leicht verschiedenem Rückfall, z.B. in [search.ts](../../module/cms.frontend.search/search.ts#L142), [groups](../../module/cms.backend.groups/plugin.ts#L103), [api_keys](../../module/cms.backend.superuser.security.auth.api_keys/plugin.ts#L81), [ai.user_memory](../../module/ai.user_memory/plugin.ts#L50), [task](../../task/task/mod.ts#L169) und [requests](../../module/cms.backend.superuser.requests/mod.ts#L26). Ein gemeinsamer Helfer neben `usr` würde sie ersetzen.
- **Fehlertext im Browser** · `e?.message || String(e)` steht über 80-mal in den `pub/`-Dateien, der Server hat dafür `errMsg()`. Ein Gegenstück unter `@qino/pub/` würde reichen.
- **Nicht exportierte Core-Helfer** · [ensureSlash()](../../module/core/lib/util.ts#L18) ist nachgebaut in [git.ts](../../module/cms.backend.superuser.module.git/lib/git.ts#L73), [cms.backend.cms.seo.ranking/render.ts](../../module/cms.backend.cms.seo.ranking/render.ts#L48) und intern in [core/lib/fs.ts](../../module/core/lib/fs.ts#L39) (dort Zyklus zu `util.ts`), [mimeType()](../../module/core/lib/fileStream.ts#L20) in [ai.web](../../module/ai.web/readers/fetch.ts#L29). Ein Export vergrössert die öffentliche API, siehe 296.
- **Adresse der App im Request** · Der Core hat [urlOf(ctx)](../../module/core/lib/App.ts#L53), exportiert es aber nicht; `ctx.req.url.origin + ctx.req.appUrl` steht deshalb gut 15-mal ausgeschrieben, z.B. in [seo](../../module/seo/plugin.ts#L267), [cms.seo](../../module/cms.seo/plugin.ts#L43), [seo/nodeApi.ts](../../module/cms.backend.cms.seo/nodeApi.ts#L38), [mcp](../../module/mcp/mod.ts#L37) und [oauth_server](../../module/oauth_server/mod.ts#L16). Fünfmal in `wp/` als Rückfall von `app.url()`: [share](../../wp/cms.cont.wp.share/plugin.ts#L20), [blog](../../wp/cms.cont.wp.blog/plugin.ts#L127) (zweimal), [breadcrumb](../../wp/cms.cont.wp.breadcrumb/plugin.ts#L31) und [wp.seo](../../wp/wp.seo/plugin.ts#L44).
- **Social-Backends** · [bluesky](../../module/cms.backend.superuser.social.bluesky/plugin.ts), [mastodon](../../module/cms.backend.superuser.social.mastodon/plugin.ts), [telegram](../../module/cms.backend.superuser.social.telegram/plugin.ts) und [threads](../../module/cms.backend.superuser.social.threads/plugin.ts) teilen dasselbe Gerüst aus Formular, `act()` und `render()`.
- **CSS `flex: 1`** · rund 20 Stellen entgegen den Coding-Regeln (Basis 0), z.B. [cms.layout.backend](../../module/cms.layout.backend/pub/main.css#L82), [panel.css](../../module/cms.frontend/pub/panel/panel.css#L112), [tree.urls](../../module/cms.backend.cms.tree.urls/pub/main.css#L8), [my.tasks](../../task/cms.cont.my.tasks/pub/main.css#L251).
- **AI-Backend-Helfer** · Identisches `short()` in [agents](../../module/cms.backend.ai.agents/plugin.ts#L88) / [agents.sleep](../../module/cms.backend.ai.agents.sleep/plugin.ts#L18).
- **SEO-Ranking-Helfer** · Identisches `delta(cur, prev)` in [cms.backend.cms.seo.insights](../../module/cms.backend.cms.seo.insights/render.ts#L8) und [cms.backend.cms.seo.ranking](../../module/cms.backend.cms.seo.ranking/render.ts#L9).
- **Weitere identische Helfer** · `write()` (`EEXIST`-frei) in [cms.cont.ts](../../module/cms.cont.ts/codeFiles.ts#L5), [cms.cont.html](../../module/cms.cont.html/codeFiles.ts#L5) und [moduleTemplate.ts](../../module/cms.templateParser/moduleTemplate.ts#L11); `combine()` in [messaging.email/lib/spam.ts](../../module/messaging.email/lib/spam.ts#L16) und [security/lib/spam.ts](../../module/security/lib/spam.ts#L47); `adapters()` in [cms.backend.ai/lib/sources.ts](../../module/cms.backend.ai/lib/sources.ts#L55) und [ai/lib/request.ts](../../module/ai/lib/request.ts#L127); `cut()` in [messaging.email/render.ts](../../module/cms.backend.superuser.messaging.email/render.ts#L352) und [messaging/plugin.ts](../../module/cms.backend.superuser.messaging/plugin.ts#L461); `exists()` in [hosting/host/helper.ts](../../ops/cms.backend.hosting/host/helper.ts#L28), [sites/lib/Pool.ts](../../ops/sites/lib/Pool.ts#L61) und [backup/host/helper.ts](../../ops/cms.backend.hosting.backup/host/helper.ts#L45); `bytes()` in [hosting/render.ts](../../ops/cms.backend.hosting/render.ts#L38) und [backup/render.ts](../../ops/cms.backend.hosting.backup/render.ts#L52); `textOf()` in [ai.agent/lib/search.ts](../../module/ai.agent/lib/search.ts#L11) und [ai.agent.sleep/lib/sleep.ts](../../module/ai.agent.sleep/lib/sleep.ts#L90) sowie in [frontend.ai.chat](../../module/cms.frontend.ai.chat/pub/chat.js#L32) und [backend.ai.chat](../../module/cms.backend.ai.chat/pub/main.js#L30).
- **Zwillinge bei `my.*`** · `pub/main.js` von [my.address](../../module/cms.cont.my.address/pub/main.js) und [my.profile](../../module/cms.cont.my.profile/pub/main.js) ist bis auf Name und `t` gleich (`my.profile` nimmt das globale `t`, alle Geschwister ihren Namensraum). [my.emails](../../module/cms.cont.my.emails/pub/main.js) und [my.phones](../../module/cms.cont.my.phones/pub/main.js) unterscheiden sich nur in Texten und API-Namen. Die Konstante `OTC` steht dort, in [my.totp](../../module/cms.cont.my.totp/pub/main.js#L10) und in [stepUpDialog.js](../../module/core/pub/js/stepUpDialog.js#L8).
- **Gleiche Bedienteile im Backend** · Sortierbare Spaltenköpfe (`th()`) in [redirects](../../module/cms.backend.cms.redirects/render.ts#L122), [shorturl](../../module/cms.backend.superuser.shorturl/plugin.ts#L74) und mit anderen Pfeilen in [form](../../module/cms.backend.cms.form/render.ts#L115). `every()` in [my.domains](../../fin/cms.cont.fin.my.domains/pub/main.js#L20) und [my.subscriptions](../../fin/cms.cont.fin.my.subscriptions/pub/main.js#L25).
- **Datei als Data-URL im Browser** · Derselbe `FileReader`-Helfer steht in [studio.1](../../module/cms.layout.studio.1/pub/setup.js#L643), [messaging.email](../../module/cms.backend.superuser.messaging.email/pub/main.js#L111), [identity](../../module/cms.backend.config.identity/pub/main.js#L63), [ai](../../module/cms.backend.ai/pub/main.js#L134) (ohne Fehlerfall) und [my.image](../../module/cms.cont.my.image/pub/main.js#L50).
- **Kacheln neu laden** · Fünf [Dashboard-Kacheln](../../extras/cms.cont.dashboard.calendar/pub/main.js) (calendar, llm.limits, mail, quotes, system) haben dasselbe `main.js` mit anderem Intervall. Nur [system](../../extras/cms.cont.dashboard.system/pub/main.js) pausiert im verborgenen Tab.
- **Zwischenspeicher der Kacheln** · Sechs Dashboard-Kacheln ([calendar](../../extras/cms.cont.dashboard.calendar/plugin.ts#L15), [llm.limits](../../extras/cms.cont.dashboard.llm.limits/plugin.ts#L14), [mail](../../extras/cms.cont.dashboard.mail/plugin.ts#L10), [quotes](../../extras/cms.cont.dashboard.quotes/plugin.ts#L9), [system](../../extras/cms.cont.dashboard.system/plugin.ts#L12), [tasks](../../extras/cms.cont.dashboard.tasks/plugin.ts#L11)) haben je einen eigenen Cache mit Ablaufzeit.
- **Initialen in `wp`** · [author](../../wp/cms.cont.wp.author/plugin.ts#L28) und [comments](../../wp/cms.cont.wp.comments/plugin.ts#L12) bilden sie gleich, nur mit anderem Rückfall (`A`, `G`).
- **Boolesche Werte lesen** · Der Core exportiert [isOn()](../../module/core/lib/util.ts#L77), eigene Varianten mit leicht anderen Werten stehen in [seo/nodeApi.ts](../../module/cms.backend.cms.seo/nodeApi.ts#L34), [messaging.email](../../module/cms.backend.superuser.messaging.email/render.ts#L83), [config.webapp](../../module/cms.backend.config.webapp/nodeApi.ts#L10) und [dbtable](../../module/cms.cont.dbtable/lib/query.ts#L18).
- **Zeit und Grösse formatieren** · `YYYY-MM-DD hh:mm` per ISO-Schnitt in [currency](../../module/cms.backend.config.locale.currency/plugin.ts#L23), [geoip](../../module/cms.backend.config.locale.geoip/plugin.ts#L22) und [form](../../module/cms.backend.cms.form/render.ts#L93), immer UTC; `u2.el.time()` zeigt die Zeit des Betrachters. [fmtBytes()](../../module/cms.backend.superuser.dbfiles.transform/plugin.ts#L61) neben `<u2-bytes>`.
- **Datum prüfen** · `/^\d{4}-\d{2}-\d{2}$/` steht einzeln in [accounting](../../fin/fin.accounting/mod.ts#L12), [accounting.export](../../fin/cms.backend.fin.accounting.export/nodeApi.ts#L5), [invoice](../../fin/fin.invoice/mod.ts#L431), [payment](../../fin/fin.payment/mod.ts#L136), [subscription](../../fin/fin.subscription/mod.ts#L9), [invoice.inbox](../../fin/cms.backend.fin.invoice.inbox/lib/read.ts#L77) und [currency](../../module/locale.currency/lib/rates.ts#L77). Ein `isDate()` in `fin` würde reichen.
- **Rücksprung nur auf die eigene Site** · dieselbe Prüfung der `return`-Adresse in [fin.invoice](../../fin/fin.invoice/mod.ts#L200) und [cms.shop](../../shop/cms.shop/api.ts#L69).
- **Dateibaum durchlaufen** · `walkDir()` in [cms.frontend](../../module/cms.frontend/plugin.ts#L113) und [superuser.module](../../module/cms.backend.superuser.module/detail.ts#L13).
- **Kleinere Doppel** · `addAssets()` in [cms.cont.ts](../../module/cms.cont.ts/codeFiles.ts#L24) und [cms.cont.html](../../module/cms.cont.html/codeFiles.ts#L24), `fileSize()` in [imageEncode.ts](../../module/core/lib/transform/transformers/imageEncode.ts#L14) und [svgOptimize.ts](../../module/core/lib/transform/transformers/svgOptimize.ts#L10), die Namen der `.well-known`-Dateien in [seo/pub/main.js](../../module/cms.backend.cms.seo/pub/main.js#L6) und [verify.ts](../../module/seo/verify.ts#L39). [logLinks()](../../module/cms.backend.superuser.error_report/plugin.ts#L235) heisst wie der [Export](../../module/cms.backend.superuser.requests/mod.ts#L19) aus `requests`, hat aber eine andere Signatur.
- **Alter Name im Panel** · [more.js](../../module/cms.frontend/pub/panel/widgets/more.js#L80) verlinkt fest auf vanilla-cms.org.
- **Ohne Aufrufer im Projekt** · [CMS.parentFile()/parentText()](../../module/cms/lib/CMS.ts#L286), [beta-api-node.js](../../module/cms/pub/beta-api-node.js), [pencil.svg](../../module/cms.frontend/pub/img/pencil.svg), [abortConditional()](../../module/auth.webauthn/pub/webauthn.js#L106), [ensureProduct()](../../shop/cms.shop/mod.ts#L12).
- **Veraltete Kommentare** · [cms.text/api.ts#L143](../../module/cms.text/api.ts#L143) (`cms.versions not ported yet`), [cms.backend.cms.form/render.ts#L72](../../module/cms.backend.cms.form/render.ts#L72) (Beschreibung ohne Code darunter).
- **Superuser-Checks in `wp`-Modulen** · [wp_acf/plugin.ts#L28,L117](../../wp/cms.backend.cms.wp_acf/plugin.ts#L28), [wp_import/plugin.ts#L31,L79](../../wp/cms.backend.cms.wp_import/plugin.ts#L31), [wp.acf/fields.ts#L45,L56](../../wp/wp.acf/fields.ts#L45), [wp.acf/plugin.ts#L18-L19](../../wp/wp.acf/plugin.ts#L18-L19) prüfen `ctx.user?.superuser` statt Modul-/Node-Zugriff (entgegen CODING-RULES).
- **Migrations-Code in `install()`** · [ops/cms.backend.domain_monitor/plugin.ts#L53-L57](../../ops/cms.backend.domain_monitor/plugin.ts#L53-L57) benennt `OLD = "cms.backend.domain-monitor"` in `install()` um.
- **Eigener Shortcut-Listener in `cms.versions`** · [vers.mjs#L11-L20](../../module/cms.versions/pub/vers.mjs#L11-L20) reimplementiert `keydown`-Filterung statt `onShortcut` aus `cms.frontend/pub/js/shortcut.js` zu nutzen.
- **Rohe `rem` in `<qino-cms>`-Shadow-DOM-Widgets** · [cms.cont.form.fields/pub/widget.js#L101](../../module/cms.cont.form.fields/pub/widget.js#L101), [cms.cont.html/pub/widget.js#L7](../../module/cms.cont.html/pub/widget.js#L7) (sollte `calc(var(--rem) * x)` oder `em` sein).
- **Veraltete `<th width=…>`-Attribute** · 17 Stellen in 12 `cms.backend.*`-Modulen.
- **Weitere kleine Doppel** · `duration()` in [db.score/render.ts#L93](../../module/cms.backend.superuser.db.score/render.ts#L93) & [cron/render.ts#L109](../../module/cms.backend.system.cron/render.ts#L109), `tr` in [seo.audit/render.ts#L71](../../module/cms.backend.cms.seo.audit/render.ts#L71) & [seo.insights/render.ts#L48](../../module/cms.backend.cms.seo.insights/render.ts#L48), `selected()` in [fin.hosting/render.ts#L11](../../fin/cms.backend.fin.hosting/render.ts#L11) & [fin.subscription/render.ts#L12](../../fin/cms.backend.fin.subscription/render.ts#L12) neben `option()` in `cms.backend.fin`, `action()` in [fin.invoice/api.ts](../../fin/fin.invoice/api.ts#L170) & [fin.payment/api.ts](../../fin/fin.payment/api.ts#L86), die Liste der Identity-Felder in [identity/lib/template.ts](../../module/identity/lib/template.ts#L8) & [config.identity/nodeApi.ts](../../module/cms.backend.config.identity/nodeApi.ts#L6), `server.ts` in den Hosting-Vorlagen [qino-bun](../../ops/cms.backend.hosting/host/templates/qino-bun/files/server.ts) & [qino-deno](../../ops/cms.backend.hosting/host/templates/qino-deno/files/server.ts).
- **Methoden ohne `this` in `JassHub`** · [extras/cms.cont.jassen/hub.ts#L538-L984](../../extras/cms.cont.jassen/hub.ts#L538-L984) (`#swapRankCards`, `#stepTurn`, `#drawOne`, `#nextActiveSeat`, `#collectTrick` usw. als freie Funktionen).

### Sonderfälle und versteckte Abhängigkeiten

- **Bildgrößen** · [cms-image.js](../../module/cms.image/pub/cms-image.js#L61) hängt eine Funktion ans Bild, um ein selbst erzeugtes Resize-Event zu empfangen. Der [ResizeObserver](../../module/cms.image/pub/cms-image.js#L140) unterdrückt die erste Meldung mit einem einzigen `latestEl` und 10 ms Wartezeit für alle Bilder. Bei mehreren Bildern überschreibt das nächste die Markierung. Direkt im Observer je Bild die letzte Größe vergleichen und die bestehende Verzögerung fürs Nachladen erhalten.
- **`c1/form.mjs` ist bis auf `fileDialog` unbenutzt** · Nur der [Dateibrowser](../../module/cms.filebrowser/pub/init.mjs#L67) lädt [form.mjs](../../module/core/pub/js/c1/form.mjs) und braucht `fileDialog`. `serializeObject`, `elementValue` und das Ereignis `c1-changed` nutzt in Qino niemand, dafür laufen nach dem Laden zwei Listener bei jedem Fokuswechsel. `pickFile` im [Bildeditor](../../module/cms.image_editor/pub/imageEditor.js#L20) macht dasselbe wie `fileDialog`.
- **Bildeditor** · Die [Historie](../../module/cms.image_editor/pub/dbFileImageEditor.js#L118) startet 100 ms nach Einfügen des Containers. [loadHistory](../../module/cms.image_editor/pub/dbFileImageEditor.js#L210) braucht die Datei-ID und den Container. An deren Verfügbarkeit koppeln. „Verlauf“ und die Rückfrage beim Wiederherstellen sind fest auf Deutsch.
- **Frontend-Abhängigkeiten** · Der [Server-Status](../../module/cms.backend.superuser.state/plugin.ts#L8) pflegt die Dump-URL für Importmap und CSP getrennt vom [Browserimport](../../module/cms.backend.superuser.state/pub/main.js#L5). Die Importmap ordnet die URL sich selbst zu. Beim [Reporter](../../module/error_report/plugin.ts#L12) ist die behauptete Gleichheit bereits überholt, im Browser steht 1.3.0, im [Serverpaket](../../package.json#L135) mindestens 1.3.1 innerhalb der Hauptversion. Versionsangaben je Bibliothek an einer Stelle pflegen oder getrennte Versionen explizit dokumentieren.
- **Werkzeugerkennung** · [probe](../../module/core/lib/transform/tryCommand.ts#L13) registriert einen Reset, [Tesseract](../../module/core/lib/transform/tesseract.ts#L9) überschreibt ihn nachträglich und [ImageMagick](../../module/core/lib/transform/FileTransformer.ts#L77) wird separat zurückgesetzt. Beim nächsten Umbau die Zuständigkeit für den Reset vereinheitlichen. Sprachliste, AVIF und die Wahl zwischen IM6 und IM7 müssen weiterhin neu ermittelt werden.
- **EBICS** · [downloadSafely](../../fin/fin.bank.ebics/client.ts#L100) ersetzt während des Downloads eine interne Bibliotheksmethode. Im `finally` weist es die gebundene Funktion zurück, sodass nach jedem Aufruf eine weitere Bindung verbleibt. Ursprüngliche Methode unverändert sichern und wiederherstellen. Die Quittung muss weiterhin auf das Speichern warten, wie im [Test](../../fin/fin.bank.ebics/tests/ebics.test.ts#L31). Den Eingriff erst bei einem passenden öffentlichen Hook ganz entfernen.

## API

### 1. Idempotency-Keys als Framework-Standard

Writes akzeptieren einen `Idempotency-Key`-Header; die Antwort wird zum Key gespeichert und bei einem Retry mit demselben Key wiederholt, statt die Aktion erneut auszufuehren. Verhindert Doppel-Bestellungen bei Timeout, Reconnect oder Doppelklick.

Vorschlag: zentral im api-Layer fuer alle POST/PUT, mit TTL-behafteter Ablage; Module muessen nichts tun.

### 2. Cursor-Pagination als Default-Contract

Listen-Endpoints antworten einheitlich `{ items, nextCursor }`, weiter geht es mit `?cursor=`. Stabil, wenn sich Daten zwischen zwei Seiten aendern, und ohne die wachsenden Kosten grosser Offsets.

Vorschlag: eine Paging-Form fuer alle Listen erzwingen, statt pro Modul eigene `offset`/`limit`-Parameter.

### 3. Selective Fields / Includes

Der Client bestimmt den Umfang: `?fields=id,title` liefert nur diese Felder, `?include=author,files` laedt Verknuepftes mit und spart N+1-Folgerequests. GraphQL-Effekt ohne GraphQL.

Vorschlag: Parsen, Validieren gegen das erlaubte Feld-Set und das Aufloesen der Includes zentral im api-Layer.

### 22. Deklaratives Rate-Limiting direkt am `ApiTree`-`Verb`

`access`, `input` und `requireStepUp` sind am `Verb` deklarativ ([qino/module/core/lib/api/types.ts](../../module/core/lib/api/types.ts)); Schutz vor Missbrauch auf oeffentlichen Endpunkten (Formulare, Buchung, Passwort-Reset, MCP, AI-Chat) ist bisher Sache der einzelnen Module oder existiert nicht.

Vorschlag: optionales `rateLimit: { max, window }` direkt am `Verb`, zentral in `invoke()` geprueft und bei Ueberschreitung an das bestehende `suspicious`-Event gekoppelt.

## Betrieb

### 4. Maschinenlesbarer Health-Endpunkt

Health-Checks werden im Backend-Panel gerendert ([qino/module/cms.backend.system/plugin.ts](../../module/cms.backend.system/plugin.ts#L46)). Fuer Monitoring gibt es keinen kleinen, maschinenlesbaren Health-Endpunkt.

Vorschlag: `/api/core/health` oder ein Core-/System-Endpoint mit minimalem Status und optional detaillierten Checks fuer Superuser.

Dazu gehört auch eine Meldung von sich aus: Schlägt ein Check an, erfährt es niemand, der nicht ins Backend schaut. `projects/zuschlagen.ch/module/tender/healthChecks.ts` schickt darum selbst eine Mail (`alarm()`).

### 12. Request-Body und Query nur auf Wunsch loggen

Core serialisiert standardmaessig den kompletten geparsten Body ins Log und persistiert die volle URL
inklusive Query ([qino/module/core/lib/ctx/init.ts](../../module/core/lib/ctx/init.ts#L65)). Secrets
werden per Key-Blocklist maskiert; wer gar keine Bodies aufbewahren will, kann das heute nicht
abschalten.

Vorschlag: Body- (und optional Query-)Logging als Schalter, der Default bleibt offen. Eine Allowlist
ist bewusst verworfen — sie macht das Log fuer den Normalfall unbrauchbar.

### 274. Datei-Historie statt Backup-Dateien

`fileEditor.save` kopiert vor jedem Schreiben die alte Fassung flach in den `tmp`-Ordner des Moduls
([qino/module/fileEditor/plugin.ts](../../module/fileEditor/plugin.ts#L27)). Der Name ist der
urlencodete volle Pfad plus Millisekunden, es gibt keinen Autor, der Ordner waechst unbegrenzt, und
`tmp` heisst eigentlich "darf jederzeit weg". `cms.cont.html` schreibt `html`/`css`/`js` eines Nodes
([qino/module/cms.cont.html/api.ts](../../module/cms.cont.html/api.ts#L33)) und sichert gar nichts.
"Wer hat wann welche Code-Datei geaendert" ist damit nicht zu beantworten — und gerade der
Bot-Pfad ueber MCP braucht das, weil `cms.cont.html` bewusst ohne Step-up auskommt.

Vorschlag: eine Tabelle `file_history` (path, usr_id, ip, created, content) in core, Inhalt inline
statt im Dateisystem — Code-Dateien sind ein paar KB Text. Eine Zeile = eine Fassung nach dem
Speichern: Historie ist ein SELECT, der Diff die Differenz zweier Zeilen, Wiederherstellen ein
Zurueckschreiben von `content`. Beim ersten Save eines Pfades den Vorzustand als Zeile ohne Autor
sichern, bei unveraendertem Inhalt keine Zeile. Eine Funktion in core, die `fileEditor` und
`cms.cont.html` gemeinsam aufrufen; die tmp-Backups entfallen.

Bewusst nicht ueber `dbfiles`: dessen `deleteUnlinkedDbFiles()`
([qino/module/core/lib/DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L18)) raeumt weg, was
niemand referenziert — eine Historie, die der Garbage-Collector loeschen kann, ist keine. Das
md5-Dedup ist bei dieser Dateigroesse den Anschluss an den Layer nicht wert.

### 31. Minimale persistente Job-Queue (`job`-Tabelle + Worker)

Langsame Seiteneffekte wie Bestell-Mails ([qino/shop/cms.shop.mail/plugin.ts](../../shop/cms.shop.mail/plugin.ts#L62)), PDF-Erzeugung, Webhooks oder AI-Nachbearbeitung blockieren heute entweder den Request oder laufen als ungesicherte Background-Promises, die bei einem Prozess-Neustart verloren gehen.

Vorschlag: eine kleine `job`-Tabelle in Core (oder einem schlanken Modul auf Basis von `cron`) mit Retry, Backoff und einfacher Backend-Uebersicht. Haelt den Request-Pfad dauerhaft leicht, ohne eine externe Queue-Infrastruktur einzufuehren.

### 24. Tenant-Snapshot (Backup & Restore pro `App`)

Mehrere `App`-Instanzen laufen parallel in einer Laufzeit, aber fuer Migrationen, Staging-Klone und Notfall-Restores fehlt ein einheitlicher Snapshot-Befehl pro Tenant.

Vorschlag: ein CLI- und Superuser-Werkzeug, das konsistent Datenbank-Dump und `data/`-Dateien einer `App` exportiert und wieder einspielt (inkl. einfachem Integritaets-Check).

### 25. Postgres-Dialekt-Smoke-Tests

Die taegliche Testsuite laeuft auf SQLite, das extrem nachsichtig castet. Ein grosser Teil der Dialekt-Bugs (`ONLY_FULL_GROUP_BY`, `NaN` in `sql.in`, `ILIKE` auf `uuid`/`jsonb`, `int4`-Overflow, `0000-01-01`, `varchar` ohne Laenge) faellt deshalb erst spaet auf.

Vorschlag: ein kleines Test-Target, das zumindest `core`, `cms`, `fin` und `shop` gegen Postgres (und optional MariaDB/MySQL) laufen laesst.

## Framework-Konventionen

### 6. Assets/CSP deklarativ statt in jedem `init()`

Viele Plugins registrieren in `init()` nur bedingte Frontend-Assets ([qino/module/cms.text/plugin.ts](../../module/cms.text/plugin.ts#L6), [qino/module/cms.filebrowser/plugin.ts](../../module/cms.filebrowser/plugin.ts#L37), [qino/module/cms.image_editor/plugin.ts](../../module/cms.image_editor/plugin.ts#L71), aehnlich die ai-/pexels-Hooks). Analog zur bestehenden `nodeExports`-Konvention ([qino/module/cms/lib/Node.ts](../../module/cms/lib/Node.ts#L187)) koennte ein deklaratives `cms.ready = { minAccess, editmode, scripts, csp }` zentral ausgewertet werden.

Vorbedingung: `minAccess`/`editmode`/`csp` sauber definieren, sonst entsteht eine dritte Halbkonvention.

### 283. `Ctx` mit optionalem HTTP-Teil

Ein `Ctx` wird heute immer aus einem `Request` gebaut ([Ctx.ts](../../module/core/lib/ctx/Ctx.ts#L86)). Arbeit ohne Request (Agents, Jobs) laeuft deshalb ueber `runAs` mit einem internen Request auf `core.url`, ohne Header, Body und IP ([runAs.ts](../../module/core/lib/ctx/runAs.ts)) — ein Kompromiss. Andere Frameworks trennen "wer handelt" (Rails `Current`, Laravel Jobs, Django `user.has_perm`) vom HTTP-Request.

Sauberer: `Ctx` = Identitaet, Session, Settings, Sprache, Log; `ctx.req`/`ctx.res` nur, wenn ein Request da ist. Aufwand: `ctx.req` wird rund 350-mal gelesen, auch indirekt beim Rendern. Erst angehen, wenn der Kompromiss irgendwo drueckt.

## Aus nux, noch nicht bewertet

Vier Ideen aus dem Vorgaengerprojekt. Die historische `nux`-Quelle liegt nicht mehr im Workspace —
es geht jeweils um das Konzept, nicht um die alte Implementierung.

### 7. Ein Modul beansprucht einen Request exklusiv

`nux` hatte eine einheitliche Modulkette, bei der das erste Modul mit Rueckgabe den Request uebernimmt. `qino` trennt feste Core-Routen und additive Events; das ist robuster fuer Rendering, aber weniger offen fuer "dieses Modul beantwortet den Request exklusiv" ([qino/module/core/lib/App.ts](../../module/core/lib/App.ts#L161)).

Vorschlag: nicht aus `nux` uebernehmen, aber als kleines optionales `request`-/`route`-Hook-Konzept pruefen, falls Module spaeter eigene Top-Level-Routes beanspruchen sollen.

### 8. UnCDN schreibt transitive Imports um

`qino` rewritet HTML-Importstellen, cached geholte Dateien aber unveraendert ([qino/module/uncdn/plugin.ts](../../module/uncdn/plugin.ts#L80), [qino/module/uncdn/plugin.ts](../../module/uncdn/plugin.ts#L138)). `nux` hatte die Idee, `import ... from "https://..."` in gecachten Modulen rekursiv auf lokale Proxy-URLs umzuschreiben.

Vorschlag: nur als spaetere Offline-/Proxy-Verbesserung pruefen und qinos SSRF-/Fetch-Policy unbedingt behalten.

### 9. `format` treibt Schema-Defaults

`nux` leitete aus Formaten wie `uint16` automatisch Typ, Grenzen und UI/SQL-Details ab. `qino` hat mit `StandardSchema.ts` bereits einen saubereren Ansatz, koennte aber von format-getriebenen Defaults profitieren ([qino/module/core/lib/StandardSchema.ts](../../module/core/lib/StandardSchema.ts#L1)).

Vorschlag: nur als Konzept abgleichen, nicht die alte Implementierung kopieren.

### 33. FK-Spalten erben den Typ vom Parent-PK

`qino` loest Parent-Beziehungen ueber `x-qg-parent` bereits auf ([qino/module/core/lib/db/DbField.ts](../../module/core/lib/db/DbField.ts#L58)), FK-Spalten wiederholen ihren Typ aber teils von Hand ([qino/module/cms.filebrowser/plugin.ts](../../module/cms.filebrowser/plugin.ts#L16)). `nux` hatte hier eine kleine DRY-Idee.

Vorschlag: optional beim Schema-Merge den Typ vom Parent-PK uebernehmen, falls die Child-Spalte keinen eigenen Typ setzt.

## Datenbank

### 13. `DbFile` als `rowClass` der Tabelle `file`

`DbFile` haelt heute mit `vs` einen privaten Snapshot seiner Row und cached sich im `DbFileManager` ([qino/module/core/lib/DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L57)). Die Row-Schicht koennte dasselbe: `db.table("file").rowClass = DbFile` wie bei [Usr](../../module/core/lib/rows.ts#L10). Dann faellt `vs`/`setVs()`/`ensureVs()`/`reload()` und der Manager-Cache weg — Spalten sind Accessoren, die Identity-Map und ihre Invalidierung ueber `table:update-after` bringt `DbTable` mit ([qino/module/core/lib/db/Db.ts](../../module/core/lib/db/Db.ts#L49)). Jeder Schreibweg erreicht dann den Halter von selbst, auch `tableEntriesCopyTo()`.

Nebeneffekt: `bindColumns()` erzwingt saubere Namen ([qino/module/core/lib/db/DbRow.ts](../../module/core/lib/db/DbRow.ts#L37)). Bei `file` kollidieren `access`, `size`, `md5` und `text` — jeweils Spalte (Wert) gegen Methode (wie der Wert entsteht). Und `DbFile extends File` muss weichen, `File` ist aber duenn genug fuer freie Funktionen ueber einem Pfad.

Huerde: die Row-Schicht kennt `tableRef()` nicht, `DbTable` liest immer die Live-Tabelle. Unter einem `dbScope` (Versions-Browsing, spaeter Draftmode) wuerde eine Datei die Live-Row lesen und in die app-weite Identity-Map schreiben, waehrend heute `ensureVs()` ueber die Historien-View liest und der Manager-Cache request-lokal wird. `DbRow` soll dafuer aber nicht komplizierter werden.

Vorschlag: den Scope aus der Row-Schicht heraushalten und stattdessen daran haengen, *welches* `Db`-Objekt man fragt — ein request-lokaler `Db`-View, dessen `table()` an die Views gebundene Tabellen liefert. Alternativ: Row-Objekte bleiben dem Live-Space vorbehalten, historische Sichten bleiben rohe Rows (was sie heute schon sind). Reihenfolge in jedem Fall: erst Scope klaeren, dann `file` als rowClass. Siehe auch [PLAN-row-layer.md](../plans/row-layer.md).

### 18. `UNIQUE(basis, offset)` auf `qg_setting`

`SettingItem.reader()` legt eine fehlende Row beim Lesen an ([qino/module/core/lib/SettingItem.ts](../../module/core/lib/SettingItem.ts#L20)) — das ist gewollt, denn ohne Row wuerde item.js einen frisch autovivifizierten Branch fuer ein Primitive halten und beim naechsten Write pro Kind eine zweite Zeile einfuegen ([qino/module/core/lib/SettingItem.ts](../../module/core/lib/SettingItem.ts#L33)). Ungeschuetzt ist nur die Gleichzeitigkeit: zwei parallele Reads desselben fehlenden Keys fuegen beide ein, und die Duplikate raeumt hinterher ein Health-Check auf ([qino/module/core/healthChecks.ts](../../module/core/healthChecks.ts#L83)).

Vorschlag: die Eindeutigkeit dort erzwingen, wo sie gilt — `UNIQUE(basis, offset)` auf `qg_setting`, Insert als Upsert. Der Health-Check faellt danach weg. Voraussetzung: bestehende Duplikate einmalig bereinigen, und ein dialektneutraler Upsert-Weg im Db-Treiber.

### 30. Konvention fuer atomare Claims (`UPDATE`/`DELETE ... WHERE` + `affectedRows`)

Bei einmaligen Tokens, Zuordnungen und Kontingenten ([fin.bank/mod.ts](../../fin/fin.bank/mod.ts#L71-L89), [cms.shop.stock/plugin.ts](../../shop/cms.shop.stock/plugin.ts#L33-L56)) fuehrt Read-then-Write unter Nebenlaeufigkeit zu doppelten Buchungen oder Oversells (`fin.payment.apply()` und `fin.invoice` nutzen das Muster bereits).

Vorschlag: als verbindliche Konvention (und ggf. kleiner Helper) Zustandsuebergaenge und Kontingent-Abbuchungen ueber bedingtes `UPDATE`/`DELETE ... WHERE <bedingung>` mit Pruefung von `affectedRows === 1` abwickeln.

## CMS

### 32. `cmspid`/`lang` auf die kanonische URL umleiten

Eine Page laesst sich ueber `?cmspid=<id>` rendern, unabhaengig davon, welche URL im URL-Mapping auf sie
zeigt. Derselbe Inhalt ist damit unter zwei Adressen erreichbar — die kanonische und die Parameter-Form.

Vorschlag: `cmspid` (und `lang`) als Einstieg behalten, aber auf die gemappte URL weiterleiten, statt
direkt zu rendern — nur ausserhalb des Edit-Modus, dort ist `?cmspid=` gewollt.

### Layout für alle Unterseiten wechseln

Das Layout hängt an jeder Seite einzeln. Wer es bei `root` wechselt, ändert nur neue Seiten; für die bestehenden
muss man Backend → CMS → Modules finden. Die API kann es schon (`recursive`, [api.ts](../../module/cms/api.ts#L286)),
das [Panel](../../module/cms.frontend/pub/panel/widgets/settings.js#L74) bietet es nicht an.

Vorschlag: beim Wechsel fragen «auch für alle Unterseiten?». Vorsicht: Backend- und Systemseiten haben eigene Layouts.

### Bilder im Text sichtbar tauschen

Ein Bild im Fliesstext lässt sich nur mit Ctrl+Doppelklick im Bildeditor öffnen, im Code selbst «hidden shortcut» genannt
([init.mjs](../../module/cms.image_editor/pub/init.mjs)). Das Bildsymbol in der Ecke haben nur Bilder von Bausteinen.
Auf dem Mac bleibt der Umweg über Zahnrad → Dateien → Stift.

Vorschlag: das Symbol auch bei Bildern im Text zeigen, oder ein Knopf neben dem Feld «Alt text».

### 279. Combobox fuer dynamische Listen (z. B. Benutzer)

Auswahllisten laden heute alles vorab: die Benutzerauswahl im Messaging-Panel holt jeden Benutzer
ohne Limit ([qino/module/cms.backend.superuser.messaging/plugin.ts](../../module/cms.backend.superuser.messaging/plugin.ts#L357)).
Bei vielen Benutzern wird das langsam und unbedienbar.

Vorschlag: ein gutes Combobox-Modul, das beim Tippen serverseitig sucht (Tastatur, Screenreader,
Mehrfachauswahl); eventuell in u2 zu realisieren, damit es jeder Konsument nutzen kann.

### 34. Row-Widgets fuer Module ohne eigene Backend-Seite

Adresse ([user.profile](../../module/user.profile/)) und Bild ([user.image](../../module/user.image/))
eines anderen Benutzers sieht und bearbeitet im Backend niemand (ohne fin). Eine Karte in der Benutzer-
Detailansicht erscheint aber nur, wenn das beisteuernde Modul eine eigene Backend-Seite hat — deren
Zugriff ist das Recht ([dashboard.ts](../../module/cms.backend/lib/dashboard.ts#L52)).

Vorschlag: Ohne eigene Seite gilt das Recht der Seite der Detailansicht (hier die Benutzerverwaltung,
wo Namen und Passwoerter schon geaendert werden). Dann je ein `backendRowWidget.usr` in user.profile und
user.image; die Adresse faellt aus der fin.party-Karte weg.

### Unterseiten einer geplanten Seite (so gewollt, vielleicht zu ändern)

Kein Fehler, von Tobias am 28.12.2026 bestätigt: Eine neue Seite ist ab sofort online, auch unter einer Seite,
deren Start in der Zukunft liegt ([#createChild()](../../module/cms/lib/Node.ts#L561) setzt `online_start` auf jetzt,
[isOnline()](../../module/cms/lib/Node.ts#L260) erbt nur bei `null`). Das war schon im PHP-Original so.
`online_start` ist zugleich das Veröffentlichungsdatum, der Blog sortiert danach. Leer anlegen und erben würde es verlieren.

Folge: Die Unterseite ist per Link erreichbar, und die Suche kann sie vor dem Termin finden. Wer das nicht will,
setzt bei ihr denselben Start oder stellt sie auf «vererbt».

Falls es sich ändern soll: beim Anlegen den Start der Elternseite übernehmen, wenn er in der Zukunft liegt. Das Datum bleibt so erhalten.

### `identity.setFile()`-Helfer neben `identity.file()`

`identity` exportiert `file(app, name)` zum Lesen von Logo/Icon/Font ([mod.ts](../../module/identity/mod.ts#L5)), aber keinen Schreib-Helfer. Sowohl [cms.layout.studio.1](../../module/cms.layout.studio.1/plugin.ts#L155) als auch [cms.layout.wp.1](../../wp/cms.layout.wp.1/detect.ts#L319) schreiben deshalb direkt in `identity_file`. Ein kleiner `setFile(app, name, file)`-Export hält die Tabelle gekapselt.

### `cms.layout.standard.2` header on touch / no-hover devices

[main.css](../../module/cms.layout.standard.2/pub/main.css#L30-L41,L70) zeigt `#head-nav` auf Desktops mit Maus (`width >= 48rem` und `hover: hover`) inline an; unter `(hover: none)` (Touch-Desktops / headless) klappt es hinter den „Menu"-Button. Prüfen, ob ab einer Breite unabhängig von `hover` eine sichtbare Top-Nav gewünscht ist (WP/Astra-Erwartung).

### Shop-Produktliste als Bild-Grid (WooCommerce-Vergleich)

`cms.cont.shop.category` ([plugin.ts](../../shop/cms.cont.shop.category/plugin.ts)) und `cms.cont.shop.product` ([plugin.ts](../../shop/cms.cont.shop.product/plugin.ts)) stapeln Produkte mit grossem verlinktem `h2`, Bestelltabelle und Button statt einem Produkt-Bildgrid (gesehen in `projects/wp-compare` `/de/shop`).

## Zurueckgestellt

Aus [issues.md](issues.md) verschoben; die urspruenglichen Issue-Nummern bleiben zur Zuordnung erhalten.
Bewusst zurueckgestellt, aktuell nicht zur Umsetzung vorgesehen.

| Issue | Prio | Grund |
| --- | ---: | --- |
| 288. Init-Modul pro Flexible-Container (frueher `$vars['init-child-module']`) | 8 | Erst wenn gebraucht; heute reicht das App-Setting. Weg: das Layout gibt beim Anlegen `node.cont("foot", { settings: { "default module": "…" } })` mit, die Init in [cms.cont.flexible](../../module/cms.cont.flexible/plugin.ts#L36) liest `node.settings["default module"]()` vor dem App-Setting. Render-Variablen gehen nicht: der Client ueberschreibt sie. |
| 180. CSP `enforce` statt `report only` | 3 | Blockiert von `style=""`- und `onclick=`-Attributen. Report-only laeuft und meldet; der Schritt auf enforce lohnt erst, wenn die Attribute weg sind. |
| 218. childXML ohne Tiefen-/Mengenbegrenzung | 10 | Mittelfristig unwichtig. Die Begrenzung machte `#fromXmlNode` komplizierter, als das Risiko wert ist. |
| 45. HSTS erreicht `dbFile`- und statische Responses nicht | 10 | HSTS ist host-weit: eine Antwort armiert die Policy fuer den ganzen Host, jede weitere ist Wiederholung. Kein Loch, nur Ungleichmaessigkeit. |
| 254. Transform-Cache waere fuer generische Quellen nicht inhaltsadressiert | 8 | Der Cache ist heute inhaltsadressiert: jede Quelle ist ein `DbFile`, und dessen Pfad *ist* die md5. Der Mangel betrifft nur hypothetische Quellen mit veraenderlichem Pfad, die es nicht gibt. |
| 221. Node-/File-Suche liefert fertiges HTML mit Inline-Styles | 3 | Die Combobox ist bewusst generisch: sie nimmt beliebiges `html` pro Option. Der Server ist die eine Stelle, die weiss, wie ein Seiten- und wie ein Datei-Treffer aussieht — reine Daten hiessen, dass jede Ansicht beide Formen kennen und verzweigen muss. Ein Bot liest das Markup ohnehin, und `value` steht schon drin. |
| 277. Datei-Volltextsuche faellt ausserhalb MySQL auf `LIKE %s%` zurueck | 4 | Der Full-Scan spielt erst bei sehr vielen Dateien eine Rolle, die schlechteren Treffer aber sofort: der Fallback findet Substrings statt Woerter. Betrifft jede SQLite- und Postgres-Site, also auch die produktive. |
| 40. Superuser-State-Dump ruft Getter auf und zeigt Secrets leicht mit | 8 | Das Modul wird selten installiert und ist dann nur dem Superuser zugaenglich — wer es sieht, darf den Serverzustand ohnehin inspizieren. Die vorgeschlagene Redaction ist ausserdem nicht ohne dump.js-Aenderung baubar. |
| 198. Settings-Cache ist prozesslokal | 8 | Wirkt erst bei mehreren Prozessen auf einer Datenbank. Heute laeuft pro Site genau ein Prozess, und im Code schreibt alles ueber `SettingItem`. |
| 23. UnCDN-Cache hat keine automatische Eviction | 6 | Eviction wurde gebaut und am 2026-09-14 wegen +19 Zeilen / +917 Bytes zurueckgenommen. Wirkt erst, wenn der 50-MB-Deckel voll ist. |
| 11. Locale-Import laeuft bei jedem frischen Modul-Link | 6 | Nur Bootzeit, nicht der Request-Pfad. Zusammen mit 84 anschauen. |
| 84. Locale-Import bleibt N+1 | 6 | Nur Bootzeit; der Import laeuft bereits in einer Transaktion. Zusammen mit 11 anschauen. |
| 197. Request-lokaler Zustand haengt stark an `getCtx()` | 6 | Tests setzen den Kontext schon mit `requestStorage.run`. Eine eigene Scope-API waere ein Umbau ohne konkreten Bedarf. |
| 191. Technische Routen laufen noch durch die volle Request-Initialisierung | 5 | Reine Optimierung; der Vorschlag ist selbst nur ein "pruefen". |
| 144. FileEditor hat keinen Lost-Update-Schutz | 6 | Nur Superuser bzw. signierte Links, das Backup faengt Verluste auf. |
| 184. Passwort-Policy ist nur Mindestlaenge 8 | 5 | Mindestlaenge 8 entspricht NIST 800-63B. Eine Blocklist waere ein Feature, kein Mangel. |
| 10. Admin-Plugins sind funktional gut, aber strukturell breit | 8 | Strukturfrage ohne Fehler; lohnt erst, wenn ein Plugin ohnehin umgebaut wird. |
| 169. `CMS.filter()` mischt zwei Filtersprachen | 7 | API-Stilfrage ohne Laufzeiteffekt; ein klarer Zielentwurf fehlt. |
| 271. Lange Parameterlisten statt Optionen-Objekte | 8 | `Session`-Konstruktor ([SessionManager.ts](../../module/core/lib/SessionManager.ts#L31)); bei Bedarf umstellen. |
| 131. Draftmode ist geparkt | 5 | Halb fertig: nur die Wahl des Draft-Spaces im Editmode steht, Lese-/Schreib-Routing und der Change-Push fehlen. Erst mit einem konkreten Bedarf fertig bauen. |

### 131. Draftmode ist geparkt

Mit dem Setting `draftmode` sollte der Editmode in Space 1 arbeiten, Besucher sehen Space 0, `publish-node` kopiert Draft nach Live ([draftmode.ts](../../module/cms.versions/draftmode.ts#L8)). [plugin.ts](../../module/cms.versions/plugin.ts#L31) importiert die Datei nicht, solange das Routing fehlt.

Fertig ist nur die Space-Wahl im Editmode (`applyDraftSpace`). Auskommentiert und offen:

- Space-Routing für `table:insert/update/delete-before`
- Feld-Sync zwischen den Spaces für `page`
- space-bewusstes Lesen in `node:construct` / `node:children`
- `node:sql`-Rewrite
- Change-Push: hing am nicht mehr existierenden `serverInterface::after` ([draftmode.ts](../../module/cms.versions/draftmode.ts#L116)), dadurch wird `cms_vers_changed` nie gesetzt; der Client-Teil ist ebenfalls auskommentiert ([draftmode.mjs](../../module/cms.versions/pub/draftmode.mjs#L97)). Wieder anschliessen an den aktuellen Api-Hook oder neu bauen.

Siehe auch #13 (`dbScope` und Row-Schicht).

### 198. Settings-Cache ist prozesslokal

`SettingItem` haelt gelesene Settings bis zu 2h im Speicher des Prozesses ([qino/module/core/lib/SettingItem.ts](../../module/core/lib/SettingItem.ts#L11)). Schreibt ein anderer Prozess oder jemand direkt in die Datenbank (zweite Instanz hinter einem Load Balancer, separates CLI-/Cron-Skript, Deploy mit kurz parallel laufenden Prozessen, `sqlite3` von Hand), sieht die laufende Instanz die Aenderung erst nach Ablauf des TTL oder nach einem Neustart.

Vorschlag, sobald qino mit mehreren Prozessen laufen soll: Cache-Invalidierung ueber eine DB-Version, kurzer TTL fuer kritische Settings oder ein explizites Reload-Signal.

### 254. Transform-Cache waere fuer generische Quellen nicht inhaltsadressiert

Der Cache-Key ist Pfad + Dateigroesse + Optionen + Toolchain ([qino/module/core/lib/transform/FileTransformer.ts](../../module/core/lib/transform/FileTransformer.ts#L144)). Das ist in der Praxis inhaltsadressiert, denn der einzige Nutzer ist `DbFile`, und dessen Pfad ist die md5 des Inhalts — andere Bytes, anderer Pfad, anderer Key. Der Transformer ist aber generisch exportiert: eine Quelle mit veraenderlichem Pfad bekaeme bei gleicher Groesse den alten Treffer. `knownMime` beeinflusst die Pipeline und steht ebenfalls nicht im Key.

Solange nur dbfiles transformiert werden, ist das kein reales Problem. Erst ein zweiter Nutzer mit eigenen Pfaden macht es zu einem — dann entweder Content-Hash fuer solche Quellen oder die Inhaltsadressierung als dokumentierte Voraussetzung, plus den effektiven MIME-Typ im Key. Der `DbFile`-Hotpath soll billig bleiben.

### 221. Datei-Suche liefert fertiges HTML mit Inline-Styles

`searchFiles()` baut pro Treffer einen fertigen `html`-String mit Inline-Styles: das Thumbnail als `<div style="background:url(...); float:left">` ([qino/module/cms/api-exports.ts](../../module/cms/api-exports.ts#L272)). Die Seitensuche liefert seit u2-combobox reine Daten (`value`, `label`, `description`).

Was bleibt: die Treffer als `label`, `description`, `image`. Einziger Nutzer ist die Linksuche im [Texteditor](../../module/cms.frontend/pub/inline/rte.js).

### 277. Datei-Volltextsuche faellt ausserhalb MySQL auf `LIKE %s%` zurueck

Die Suche im extrahierten Dateitext nutzt auf MySQL den Fulltext-Index (`MATCH ... AGAINST`), auf allen anderen Dialekten ein `LIKE %s%`. Drei Stellen: [cms.filebrowser/plugin.ts](../../module/cms.filebrowser/plugin.ts#L66), [cms/api-exports.ts](../../module/cms/api-exports.ts#L289) und die Backend-Liste [cms.backend.superuser.dbfiles/plugin.ts](../../module/cms.backend.superuser.dbfiles/plugin.ts#L98), wo der Fallback auch `f.name` mitnimmt. Der Fallback ist ein Full-Scan und findet nur Substrings, keine Woerter — `MATCH` findet `Rechnung` in `Rechnungen`, `LIKE %Rechnung%` findet `Rechnung` mitten in einem anderen Wort.

Vorschlag: pro Dialekt der passende Volltext-Mechanismus (SQLite FTS5, Postgres `tsvector`) hinter einer gemeinsamen Bau-Funktion, analog zu `sqlSearch`. Gehoert zum Dialekt-Konzept, nicht in die einzelnen Suchen.

### 40. Superuser-State-Dump ruft Getter auf und zeigt Secrets leicht mit

`cms.backend.superuser.state` dumpt `node.app` und `ctx` mit `callGetters: true`, `inherited: true`
und Tiefe 2 ([cms.backend.superuser.state/plugin.ts](../../module/cms.backend.superuser.state/plugin.ts#L47)).
Damit landen Settings/API-Keys/Sessiondaten im Dump, und die Getter laufen beim Anschauen mit.

Zurueckgestellt 2026-09-13: das Modul wird selten installiert und ist dann nur dem Superuser
zugaenglich. Serverzustand zu sehen ist der Zweck des Moduls, nicht sein Fehler.

Falls es doch angefasst wird, bleiben zwei Teile uebrig — der zweite ist der interessantere:

- **Redaction nach Key-Namen** ist mit dump.js 1.5.2 nicht baubar: `customRender` bekommt nur den
  Wert, nie den Schluessel. Braeuchte eine API-Erweiterung in dump.js plus Versions-Bump, und
  clientseitig haengt der Dump an einer gepinnten CDN-URL.
- **`callGetters: true` fuehrt beim Anschauen Code aus** — eine Debug-Ansicht, die den Zustand
  veraendert, den sie zeigt. Dass das bekannt ist, steht schon im Code: `safeRender` faengt
  item.js-Proxies ab, damit kein Autoviv passiert, deckt aber nur Proxies und keine normalen
  Getter ab. Default aus plus GET-Param zum Zuschalten waere die kleine Loesung.

### 45. HSTS erreicht `dbFile`- und statische Responses nicht

`Strict-Transport-Security` entsteht im `route`-Hook auf `ctx.res.headers`
([core/plugin.ts](../../module/core/plugin.ts#L219)). Statische Dateien antworten vor `Ctx.create()`
und sehen den Hook nie ([App.ts](../../module/core/lib/App.ts#L146)); `dbFile` feuert ihn zwar, baut
aber eine eigene `Response` und verwirft `ctx.res`.

Zurueckgestellt 2026-09-13: HSTS ist host-weit, nicht pfadweit. Eine einzige Antwort setzt die
Policy fuer den ganzen Host — wer die Seite aufruft, holt zuerst ein Dokument. Bleibt der Randfall,
dass der einzige Kontakt mit dem Host ein statisches Asset ist (verlinktes Bild, Bot).

Umgesetzt und am 2026-09-13 wieder verworfen: der Hook auf `response-ready` (feuert in `#finish()`,
dem einen Ausgang, den jede Antwort passiert). Funktionierte auf allen Pfaden, kostete aber bei
gleicher Zeilenzahl 175 Bytes mehr — zu viel fuer den Gegenwert.

**CSP ist hier kein Thema (geprueft 2026-09-13):** eine CSP auf einer Nicht-HTML-Antwort greift nur,
wenn die Datei als Dokument navigiert wird. `dbFile` deckt genau diese Faelle bereits ab und
direkter, als eine allgemeine CSP es koennte ([DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L132)):
hochgeladenes HTML wird per Mime-Downgrade zu `text/plain`, SVG bekommt `script-src 'none'`, dazu
`nosniff`.

### 218. childXML ohne Tiefen-/Mengenbegrenzung

`#fromXmlNode()` erzeugt rekursiv Pages/Conts aus der `childXML`-Einstellung ohne Tiefen- oder
Mengenlimit ([qino/module/cms/lib/Node.ts](../../module/cms/lib/Node.ts#L607)).

Umgesetzt und am 2026-08-19 wieder verworfen: ein durch die Rekursion gereichtes Budget plus
Tiefenzaehler. Funktionierte, war aber mehr Maschinerie, als der Fall verlangt.

**Idee dazu (2026-08-19):** eine eigene Spalte `child_template` statt eines Schluessels in
`settings`. Schreiben darf sie, wer auf dem Node access 3 hat — dieselbe Achse wie ueberall, nur
eine Stufe hoeher als die 2, mit der `settings` offen steht. Damit waere die Frage nach Grenzen
weitgehend erledigt: wer die Vorlage setzen darf, darf den Baum ohnehin bauen.

### 180. CSP `enforce` statt `report only`

`report only` ist Default und aktiv: der Header wird gesetzt, Inline-Scripts und -Styles bekommen
ihre Hashes ([core/plugin.ts](../../module/core/plugin.ts#L82), [core/plugin.ts](../../module/core/plugin.ts#L265)),
Verstoesse landen ueber `report-to`/`report-uri` im `error_report`-Modul
([error_report/plugin.ts](../../module/error_report/plugin.ts#L89)).

Offen ist nur `enforce`. Blocker: die `style=""`-Attribute (Hashes decken sie nicht ab, dafuer
braeuchte es `'unsafe-hashes'`) und die verbleibenden `onclick=`-Attribute im Backend.

### 271. Lange Parameterlisten statt Optionen-Objekte

**Zu ueberlegen:** die verbleibenden Stellen aus Issue 271 bei Bedarf auf Optionen-Objekte
umstellen; vorerst unveraendert lassen.

- [Session-Konstruktor](../../module/core/lib/SessionManager.ts#L31): `new Session(db, id, token, data, isNew)`.

### 23. UnCDN-Cache hat keine automatische Eviction

Ist der Deckel erreicht (`maxCacheBytes`, default 50 MB), antwortet jeder weitere Miss mit
507 "Cache full" ([uncdn/plugin.ts](../../module/uncdn/plugin.ts#L69)) — dauerhaft, denn nichts
raeumt von selbst auf. Es gibt zwar einen Cleanup, der `app.dir + "cache/"` samt uncdn-Unterordner
nach `atime` aelter als zwei Tage durchgeht ([healthChecks.ts](../../module/core/healthChecks.ts#L253)),
aber der ist eine Handlung im Backend und wird erst ab 100 alten Dateien angeboten.

Der urspruengliche Punkt — `directorySize()` laeuft bei jedem Miss rekursiv ueber den Cache
([uncdn/plugin.ts](../../module/uncdn/plugin.ts#L36)) — ist fuer sich genommen klein: bei einem
Treffer ist der Handler schon mit `serveFile()` durch ([uncdn/plugin.ts](../../module/uncdn/plugin.ts#L114)),
und ein Miss braucht eine URL unter einem per CSP deklarierten Praefix, eine erlaubte Endung und
eine 200 vom CDN. Bei 50 MB Deckel und 1 MB pro Asset sind das Dutzende Dateien, ein paar Mal im
Prozessleben.

Beides faellt in einem Aufwasch: ein Walk, der Pfad, Groesse und mtime liefert, dann die am
laengsten ungenutzten loeschen statt 507. Als Nutzungsstempel taugt die mtime, per `Deno.utime`
im Hintergrund aufgefrischt — aber nur wenn sie ueber einen Tag alt ist, sonst kostet jeder
Treffer einen Write. Der FileTransformer macht es genau so ([FileTransformer.ts](../../module/core/lib/transform/FileTransformer.ts#L156)).
`atime` waere gratis zu haben (relatime liefert die noetige Tagesaufloesung, healthChecks nutzt es
schon), faellt aber auf `noatime`-Mounts stumm auf FIFO zurueck.

Umgesetzt und am 2026-09-14 zurueckgenommen: kostete +19 Zeilen / +917 Bytes. Funktionierte
(200 statt 507; von zwei Fuellern flog nur der aeltere raus; der Trefferpfad blieb bei null
zusaetzlichen Syscalls, weil eine prozesslokale Map den letzten Refresh haelt statt `Deno.stat`).
Ein In-Memory-Cache fuer den Inhalt wurde dabei verworfen: ein Treffer kostet 64 µs fuer den
Dateizugriff gegen 0.04 µs fuer ein Map-Lookup, aber die Antworten sind `immutable` mit einem
Jahr max-age — der Browser holt jedes Asset einmal pro Besucher, es gibt keinen heissen Pfad.

### 11. Locale-Import laeuft bei jedem frischen Modul-Link

`#linkOne()` importiert bei jedem frischen Modul-Link die Locale-Dateien; bei einem neuen App-Boot damit erneut. Bereits gelinkte Module werden bei erneutem `init()` inzwischen uebersprungen ([ModuleManager.ts](../../module/core/lib/ModuleManager.ts#L228)). `#loadLocales()` liest JSON und schreibt ohne Inhaltsvergleich ueber `LangManager.import()` in `smalltext` ([ModuleManager.ts](../../module/core/lib/ModuleManager.ts#L386)).

Vorschlag: Locale-Import checksum-basiert machen oder im Dev-Modus aggressiver, im Prod-Modus sparsamer. Das wuerde Bootzeit und unnoetige DB-Reads reduzieren, ohne die Modul-Konvention zu aendern.

### 84. Locale-Import bleibt N+1

`LangManager.import()` laedt vorhandene Eintraege inzwischen gesammelt in einem `SELECT ... LEFT JOIN` und ueberspringt Writes, wenn nichts fehlt ([LangManager.ts](../../module/core/lib/LangManager.ts#L184)). Fehlende Eintraege werden in der Transaktion aber noch einzeln eingefuegt (`INSERT` pro Eintrag).

Vorschlag: fehlende Writes batchen oder einen dialektfaehigen Upsert nutzen. Die Transaktion allein ersetzt keinen atomaren Upsert bei parallelen Importen.

### 197. Request-lokaler Zustand haengt stark an `getCtx()`

`Ctx` nutzt AsyncLocalStorage, und mehrere Manager-Funktionen brauchen implizit einen laufenden Request ([qino/module/core/lib/ctx/Ctx.ts](../../module/core/lib/ctx/Ctx.ts#L137), [qino/module/core/lib/DbTextManager.ts](../../module/core/lib/DbTextManager.ts#L78), [qino/module/core/lib/DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L88)).

Vorschlag: explizites `app.runScope(fn)` fuer Request/Cron/Test-Kontexte pruefen, damit Nicht-HTTP-Pfade sauberer werden.

### 191. Technische Routen laufen noch durch die volle Request-Initialisierung

Statische Dateien koennen frueh bedient werden, aber `dbFile` und `api` laufen nach `initRequest()` durch Client/Session/Auth/Settings/Lang/Log ([qino/module/core/lib/App.ts](../../module/core/lib/App.ts#L159), [qino/module/core/lib/App.ts](../../module/core/lib/App.ts#L174), [qino/module/core/lib/App.ts](../../module/core/lib/App.ts#L181)). `favicon.ico` laeuft seit 2026-08-12 zusaetzlich durch den ganzen Render — bewusst in Kauf genommen, damit der Pfad ueberhaupt von einem Modul bedienbar wird.

Vorschlag: fuer wirklich technische Pfade eine leichte Vorroute oder abgestufte Init-Pipeline pruefen.

### 144. FileEditor hat keinen Lost-Update-Schutz

Der Editor liest Dateiinhalt und rendert ihn ohne Version/Hash in die Seite ([qino/module/fileEditor/view/codemirror.ts](../../module/fileEditor/view/codemirror.ts#L57), [qino/module/fileEditor/view/codemirror.ts](../../module/fileEditor/view/codemirror.ts#L65)). Beim Speichern wird nur ein Backup angelegt und dann direkt geschrieben ([qino/module/fileEditor/plugin.ts](../../module/fileEditor/plugin.ts#L29), [qino/module/fileEditor/plugin.ts](../../module/fileEditor/plugin.ts#L30)). Zwei offene Tabs oder zwei User koennen sich dadurch gegenseitig still ueberschreiben.

Vorschlag: `mtime` oder Content-Hash beim Rendern mitschicken und beim Save vergleichen. Bei Konflikt nicht schreiben, sondern Diff/Reload anbieten. Der bestehende Backup ist gut als Rettungsnetz, aber kein Konflikt-Signal.

### 184. Passwort-Policy ist nur Mindestlaenge 8

Die Passwort-Aenderung prueft nur `length < 8` ([qino/module/core/api.ts](../../module/core/api.ts#L112)). Fuer ein CMS mit Backend-Accounts ist das eine sehr kleine zentrale Policy.

Vorschlag: eine erweiterbare Passwort-Policy an zentraler Stelle, z.B. Mindestlaenge, optionale Blocklist und spaeter Kontext fuer Admin-/Normaluser.

### 10. Admin-Plugins sind funktional gut, aber strukturell breit

Einzelne Backend-Plugins sind inzwischen 20KB-Einzeldateien, z.B. Error-Report ([qino/module/cms.backend.superuser.error_report/plugin.ts](../../module/cms.backend.superuser.error_report/plugin.ts#L49)) (Request-Log wurde bereits aufgeteilt). Sie mischen Action-Handling, Query-Bau, Rendering und kleine View-Helpers.

Vorschlag: ohne Framework und ohne neue Architektur pro grossem Plugin drei lokale Dateien:

- `actions.ts` fuer mutations aus `vars`,
- `queries.ts` fuer SQL/Filter,
- `view.ts` oder `render.ts` fuer HTML.

Das passt zur vorhandenen Kompaktheit, macht Reviews aber viel leichter.

### 169. `CMS.filter()` mischt zwei Filtersprachen

`CMS.filter()` akzeptiert sowohl Options-Objekte als auch Tags-Arrays mit eigener Semantik ([qino/module/cms/lib/CMS.ts](../../module/cms/lib/CMS.ts#L152)). Beim Lesen der Aufrufer ist dadurch schwer sichtbar, welche Regeln gerade greifen.

Vorschlag: Tags als benannte Presets im Options-Objekt modellieren oder zwei Methoden anbieten.

### `List-Unsubscribe` für Mails an blosse Adressen

[send()](../../module/messaging.email/mod.ts#L42) setzt den Kopf nur für Benutzer einer Gruppe. Wer Abos selbst verwaltet, etwa `projects/zuschlagen.ch` (Morgenmail an Adressen ohne Konto), kann seinen eigenen Abmeldelink nicht als `List-Unsubscribe` mitgeben.

### `cms.cont.lang.choose` verliert die Query

Der Baustein verlinkt nur [page.url(l)](../../module/cms.cont.lang.choose/plugin.ts#L71). Auf Seiten, deren Inhalt an Parametern hängt (Suche, Detail), landet man nach dem Sprachwechsel auf der leeren Seite. Setzt der Inhalt eigene `hreflang`-Links (`ctx.res.html.link`), könnte der Umschalter diese verwenden. Umweg in `projects/zuschlagen.ch/module/cms.cont.tender/pub/main.js`.

### `mcp`: öffentliche Werkzeuge ohne Anmeldung

[mcpFetch()](../../module/mcp/mod.ts#L25) weist jeden ohne Bearer ab, auch wenn ein Endpunkt mit `access: () => true` für alle offen ist. Für ein öffentliches Angebot baut `projects/zuschlagen.ch/module/tender.mcp/plugin.ts` das Protokoll deshalb ein zweites Mal.

Vorschlag: Wer nicht angemeldet ist, bekommt nur, was er nach `access` ohnehin darf. Hat die App nichts Offenes, bleibt es beim 401, damit Clients weiterhin die Anmeldung finden. Dazu `serverInfo.name` und `instructions` je App.

### Ein Feed-Baustein wie `ics()` im Kalender

RSS wird an drei Orten von Hand zusammengesetzt: [cms.cont.blog](../../module/cms.cont.blog/plugin.ts#L158), [cms.cont.wp.blog](../../wp/cms.cont.wp.blog/plugin.ts#L182) und `projects/zuschlagen.ch/module/cms.cont.tender/lib/feed.ts`. Für Kalender gibt es dagegen `ics(entries, …)` in `calendar`. Dasselbe für Einträge mit Titel, Adresse, Datum und Text würde alle drei ersetzen.

### Eingehende Mails weiterleiten

`messaging.email` liest das Postfach ins Journal, dort muss aber jemand nachsehen. Wer sein eigenes Postfach weiterbenutzt, braucht eine Weiterleitung. `projects/zuschlagen.ch/module/tender/lib/post.ts` baut sie selbst, samt Merker, bis wohin weitergeleitet ist. Als Einstellung (`inbound.forward`) wäre sie für jede Site nützlich.

### Unzustellbare Adressen auch ohne Benutzer erkennen

Ein Massenversand lässt Adressen mit Fehler weg, aber nur über [usr_contact](../../module/messaging/lib/contact.ts#L15). Bei `{ email }` ohne Benutzer steht der Fehler nur an der Zustellung, und jeder weitere Versand geht wieder an die tote Adresse. `projects/zuschlagen.ch/module/tender/lib/watch.ts` (Zweig `after-first-mail`) schaut darum selbst in `message_delivery` nach. Eine Funktion wie `reachable(app, address)` in `messaging` wäre der passende Ort.

### Geänderte Übersetzungen eines Moduls nachziehen

Neue Texte aus `locale/*.json` kommen beim Start in die Datenbank, geänderte nicht, damit Bearbeitungen im Backend bleiben. Ein Modul kann seine eigenen Texte so nach der Installation nicht mehr verbessern. `projects/zuschlagen.ch/texts.ts` schreibt sie darum direkt in `smalltext_lang`.

Vorschlag: den ausgelieferten Text mitspeichern. Ist der aktuelle noch gleich, wurde nichts bearbeitet und der neue darf ihn ersetzen.

### Registrieren und Anmelden per Mail-Link

Wer etwas abschickt, gibt Name und Mail an, öffnet den Link und hat damit ein Konto; das Abgeschickte wartet so lange. Zweimal von Hand gebaut: [cms.cont.sites.signup](../../ops/cms.cont.sites.signup/) und [stehtrum.ch](../../../../projects/stehtrum.ch/module/market/lib/signin.ts), jeweils mit Ticket, Tempo-Grenze, Konto und gemerktem Login.

Vorschlag: ein kleines Modul auf `ticket`, das den Link verschickt, das Konto anlegt und dem Aufrufer die wartenden Daten zurückgibt.

### Mehrere Dateien aus einem Formularfeld

`<input type=file multiple>` kommt nur mit der letzten Datei an, weil `ctx.req.files[name]` eine Datei pro Name hält. [stehtrum.ch](../../../../projects/stehtrum.ch/module/cms.cont.market.offer/pub/main.js) benennt die Felder darum im Browser um (`photo0`, `photo1`, …), ohne JavaScript kommt nur ein Foto an.

### Mehrere Verkäufer im Shop

`cms.shop` und `cms.shop.rent` kennen einen Verkäufer. Ein Marktplatz unter Privaten braucht Eigentümer pro Artikel, Anfrage mit Zu- oder Absage und Nachrichten. Gebaut als [market](../../../../projects/stehtrum.ch/module/market/) in stehtrum.ch.

### Klickzählung in Mails abschaltbar

[messaging](../../module/messaging/lib/track.ts) macht aus jedem Link in einer Mail einen Kurzlink und zählt Klicks, auch bei Anmelde-Links. Eine Einstellung dagegen gibt es nicht. [stehtrum.ch](../../../../projects/stehtrum.ch/module/starter.stehtrum/texts.ts) braucht die Zahlen nicht und muss sie trotzdem im Datenschutz nennen.

Vorschlag: pro Nachricht abwählbar, etwa für Anmelde-Links und persönliche Benachrichtigungen.

### Formulardaten im Anfrage-Protokoll

[redactBody](../../module/core/lib/ctx/init.ts#L81) maskiert Passwörter und Tokens, alles andere landet im Klartext in `log.post`: Mailadressen und private Nachrichten, 30 Tage lang, auch wenn das Konto inzwischen gelöscht ist. [stehtrum.ch](../../../../projects/stehtrum.ch/module/market/lib/account.ts) leert die Spalte darum selbst, beim Löschen des Kontos und sonst nach sieben Tagen.

Vorschlag: ein Modul kann Felder nennen, die nicht ins Protokoll gehören.

### Tasks: abhaken, ohne dass der Kunde die Arbeitszeit sieht

Wer einen Task mit einem Kunden teilt, will ihn manchmal abhaken, ohne dass sichtbar wird, wie lange daran gearbeitet wurde. Heute zeigt [task](../../task/task/) allen, die ihn sehen, dasselbe: Unter-Tasks, Zeitpunkte (`created`, `done`) und wer woran ist, live und über die API. Offen: was genau verborgen sein soll (Zeitpunkte, Zwischenschritte, der Moment des Abhakens) und ob pro Task oder pro Freigabe.

### Tasks aus eingehenden Mails

Eine KI arbeitet eingehende Mails in die Tasks ein: am passenden Ort, als neuer Task oder als Ergänzung. Ist keine KI verfügbar, kommt die ganze Mail als Task hinein. Der Eingang besteht schon ([messaging.email](../../module/messaging.email/README.md#receiving), `direction: "in"` samt Spam-Wert). Zu bedenken: Der Mailtext ist fremd und darf der KI nichts auftragen können.

### Gemeinsamer `extractText`-Helfer für `string | Part[]` in `@qino/qino/ai`

Text aus `string | Part[]` zu extrahieren ist viermal dupliziert ([openai.ts#L57](../../module/ai/lib/openai.ts#L57), [ai.agent/lib/search.ts#L12](../../module/ai.agent/lib/search.ts#L12), [ai.agent.sleep/lib/sleep.ts#L86](../../module/ai.agent.sleep/lib/sleep.ts#L86), [ai.chatgpt/lib/response.ts#L28](../../module/ai.chatgpt/lib/response.ts#L28)). Ein kleiner Helfer in `module/ai` räumt die vier Kopien weg.

- **Löschaktionen in `error_report` aus `render()` lösen** · [cms.backend.superuser.error_report/plugin.ts#L52-L59](../../module/cms.backend.superuser.error_report/plugin.ts#L52-L59) führt destruktive Deletes (`delete`, `deleteGroup`, `deleteMatching`) über `node.html.post({ vars })` ([main.js#L16](../../module/cms.backend.superuser.error_report/pub/main.js#L16)) direkt in `render()` aus statt über `cms.node.api`.
- **`cms.backend`: `backend.takeOver()`-Umbenennungen in `install()`** · [backend.ts#L70](../../module/cms.backend/lib/backend.ts#L70) und 15 Aufrufer behalten Alt-Umbenennungen in `install()` (entgegen Coding-Rules «Migrationen und Altlasten»).
- **`task`: identischer DOM-Helfer `make()` dreifach dupliziert** · [dependencies.js#L8](../../task/cms.cont.my.tasks/pub/dependencies.js#L8), [details.js#L277](../../task/cms.cont.my.tasks/pub/details.js#L277) und [question.js#L4](../../task/task/pub/question.js#L4).
- **`cms.backend.shop`: implizites globales `cms` statt ESM-Import** · [rows.js#L9](../../shop/cms.backend.shop/pub/rows.js#L9), [products/pub/main.js#L8](../../shop/cms.backend.shop.products/pub/main.js#L8) und [settings/pub/main.js#L8](../../shop/cms.backend.shop.settings/pub/main.js#L8).
- **`cms.collaborate`: `rem` in Shadow Root an `document.body`** · [presence.js#L21-L34](../../module/cms.collaborate/pub/presence.js#L21-L34) sowie `200px` in [cms.frontend/pub/panel/tree.js#L155](../../module/cms.frontend/pub/panel/tree.js#L155) — besser `em` oder `calc(var(--rem) * x)`.
- **`cms.backend.cms.history`: manuelles `<u2-time>` statt `u2.el.time()`** · [plugin.ts#L109,L180](../../module/cms.backend.cms.history/plugin.ts#L109) trotz bestehendem `u2`-Import.
- **`seo`: `extractMetaContent()` dupliziert Attribut-Regex von `htmlAttr()`** · [verify.ts#L89-L93,L129-L132](../../module/seo/verify.ts#L89-L93).
- **`ops/sites/QUIRKS.md`: veralteter Hinweis auf Deno 2.9.9 / `Pool.ts#L407`** · [QUIRKS.md](../../ops/sites/QUIRKS.md#L1-L3) (Workaround liegt jetzt in `Pool.ts#L508-L510` für Deno 2.9.10).
- **`fin/tests/tools.test.ts`: `FIN`-Liste ohne `fin.hosting`** · [tools.test.ts#L7-L10](../../fin/tests/tools.test.ts#L7-L10) lässt die API-Tool-Namen von `fin.hosting` ungeprüft.
