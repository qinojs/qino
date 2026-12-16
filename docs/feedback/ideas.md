# Feature-Ideen

## Architektur & Refactoring (aus Code-Reviews)

| Issue | Wichtigkeit | Aufwand | Punkte | Zeilen Code |
| --- | ---: | ---: | ---: | ---: |
| 294. API-Handler sind untypisiert | *** | *** | 9 | +60 |
| 293. `ctx.logId` als Promise erzwingt Sonderregeln in der Db | *** | **** | 6 | −30 |
| 295. Modul-Routen sind Pfadvergleiche ohne Router | ** | *** | 6 | +60 |
| 296. Core ist Kernel und Standardbibliothek zugleich | ** | **** | 4 | ±0 |
| 297. Db-Metadaten sprechen MySQL | ** | **** | 4 | +80 |
| 324. Duplikation `cms.layout.houdini` vs. `cms.layout.standard.2` | * | *** | 3 | −80 |

### 294. API-Handler sind untypisiert

`input`/`query` sind als Schema deklariert, `execute` bekommt trotzdem `Params` und destrukturiert meist mit `: any` ([types.ts](../../module/core/lib/api/types.ts#L19), [api.ts](../../module/core/api.ts)). Dazu 59 `any` in `core/lib`, und Modul-Events sind untypisiert ([AppEvents.ts](../../module/core/lib/AppEvents.ts#L69)) — mit der Begründung, JSR verbiete Augmentation; das entfällt mit npm.

Vorschlag: ein `verb({ input, query, execute })`-Helfer, der die Params aus den Schemas ableitet (`StandardSchema` liefert den Typ schon), und Declaration Merging für Modul-Events.

### 293. `ctx.logId` als Promise erzwingt Sonderregeln in der Db

Jeder Insert/Update stempelt `log_id` und wartet dafür auf den Log-Insert des Requests ([plugin.ts](../../module/core/plugin.ts#L218), [init.ts](../../module/core/lib/ctx/init.ts#L92)). Daraus folgen `transaction:before` ([plugin.ts](../../module/core/plugin.ts#L227), [Db.ts](../../module/core/lib/db/Db.ts#L127)), `db.unit` ([Db.ts](../../module/core/lib/db/Db.ts#L141)) und die Regel, dass `*-after`-Hooks `logId` nicht awaiten dürfen. Auf SQLite belegt jeder Request für das Log eine Transaktion auf der einzigen Verbindung.

Vorschlag: Log-ID in der App vergeben (z.B. eindeutige ID statt Auto-Increment), dann ist sie synchron, und `transaction:before`/`unit` fallen weg. Ändert das Schema der Log-Tabellen (`log.id`, alle `log_id`-Spalten): Kompatibilität zum PHP-Schema prüfen. Hängt mit 187 zusammen.

### 295. Modul-Routen sind Pfadvergleiche ohne Router

Rund 20 Module hängen an `route` und vergleichen `ctx.req.appPath` selbst (z.B. [mcp](../../module/mcp/plugin.ts#L6), [telegram](../../module/messaging.telegram/plugin.ts#L27), [webauthn](../../module/auth.webauthn/plugin.ts#L59)); `api` und `dbFile` sind in [App.ts](../../module/core/lib/App.ts#L173) fest verdrahtet. Kollisionen zwischen Modulen fallen nicht auf, Routen lassen sich nicht auflisten — anders als beim api-Tree.

Vorschlag: deklarierte Routen pro Modul (Export wie `api`), Kollisionsprüfung beim Link wie `checkCollisions`. Jeder Request zahlt heute alle `route`-Listener; eine Map-Lookup wäre auch schneller.

### 296. Core ist Kernel und Standardbibliothek zugleich

Neben `App`, `Db`, `Ctx` liegen ffmpeg, OCR, pandoc, xlsx, User-Agent-Parsing, Kontakte und Login-Faktoren im Core; [mod.ts](../../module/core/mod.ts) exportiert rund 120 Namen flach, [util.ts](../../module/core/lib/util.ts) ist ein Sammelbecken. Core kennt zudem u2: Import-Map und erweiterte CSP auf jeder HTML-Seite ([plugin.ts](../../module/core/plugin.ts#L158), dort selbst als „Open" markiert).

Vorschlag: Transform, Sheets und Kontakte als eigene Module bzw. Unterpfade (`qinojs/transform`), `util.ts` nach Themen teilen. Geschmacksfrage mit viel Umbau; nur zusammen mit dem npm-Paketschnitt angehen.

### 297. Db-Metadaten sprechen MySQL

`DbField` liest die Form von `SHOW FULL COLUMNS` (`Key === "PRI"`, `Extra === "auto_increment"`, [DbField.ts](../../module/core/lib/db/DbField.ts#L44)); SQLite und Postgres bauen das in ihren Treibern nach ([DbDriver.ts](../../module/core/lib/db/DbDriver.ts#L246)). `valueTransform` bindet fast alles als String ([DbField.ts](../../module/core/lib/db/DbField.ts#L47)). Typen kommen aus der DB, Beziehungen (`x-qg-parent`) aus dem JSON-Schema — zwei Quellen.

Vorschlag: neutrales Spaltenmodell (`{ name, type, nullable, primary, auto }`) aus dem Treiber, Typen und Beziehungen aus dem Schema; native Werte binden.

### 324. Duplikation `cms.layout.houdini` vs. `cms.layout.standard.2`

[cms.layout.houdini/api.ts#L1-L57](../../module/cms.layout.houdini/api.ts#L1-L57): `api.ts`, `codeFiles.ts` und `starter()` sind fast 1:1 zwischen `cms.layout.houdini` und `cms.layout.standard.2` dupliziert.

## API

### 1. Idempotency-Keys als Framework-Standard

Writes akzeptieren einen `Idempotency-Key`-Header; die Antwort wird zum Key gespeichert und bei einem Retry mit demselben Key wiederholt, statt die Aktion erneut auszufuehren. Verhindert Doppel-Bestellungen bei Timeout, Reconnect oder Doppelklick.

Vorschlag: zentral im apt-Layer fuer alle POST/PUT, mit TTL-behafteter Ablage; Module muessen nichts tun.

### 2. Cursor-Pagination als Default-Contract

Listen-Endpoints antworten einheitlich `{ items, nextCursor }`, weiter geht es mit `?cursor=`. Stabil, wenn sich Daten zwischen zwei Seiten aendern, und ohne die wachsenden Kosten grosser Offsets.

Vorschlag: eine Paging-Form fuer alle Listen erzwingen, statt pro Modul eigene `offset`/`limit`-Parameter.

### 3. Selective Fields / Includes

Der Client bestimmt den Umfang: `?fields=id,title` liefert nur diese Felder, `?include=author,files` laedt Verknuepftes mit und spart N+1-Folgerequests. GraphQL-Effekt ohne GraphQL.

Vorschlag: Parsen, Validieren gegen das erlaubte Feld-Set und das Aufloesen der Includes zentral im apt-Layer.

### 22. Deklaratives Rate-Limiting direkt am `ApiTree`-`Verb`

`access`, `input` und `requireStepUp` sind am `Verb` deklarativ ([qino/module/core/lib/api/types.ts](../../module/core/lib/api/types.ts)); Schutz vor Missbrauch auf oeffentlichen Endpunkten (Formulare, Buchung, Passwort-Reset, MCP, AI-Chat) ist bisher Sache der einzelnen Module oder existiert nicht.

Vorschlag: optionales `rateLimit: { max, window }` direkt am `Verb`, zentral in `invoke()` geprueft und bei Ueberschreitung an das bestehende `suspicious`-Event gekoppelt.

## Betrieb

### 4. Maschinenlesbarer Health-Endpunkt

Health-Checks werden im Backend-Panel gerendert ([qino/module/cms.backend.system/plugin.ts](../../module/cms.backend.system/plugin.ts#L46)). Fuer Monitoring gibt es keinen kleinen, maschinenlesbaren Health-Endpunkt.

Vorschlag: `/api/core/health` oder ein Core-/System-Endpoint mit minimalem Status und optional detaillierten Checks fuer Superuser.

### 12. Request-Body und Query nur auf Wunsch loggen

Core serialisiert standardmaessig den kompletten geparsten Body ins Log und persistiert die volle URL
inklusive Query ([qino/module/core/lib/ctx/init.ts](../../module/core/lib/ctx/init.ts#L70)). Secrets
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
([qino/module/core/lib/DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L16)) raeumt weg, was
niemand referenziert — eine Historie, die der Garbage-Collector loeschen kann, ist keine. Das
md5-Dedup ist bei dieser Dateigroesse den Anschluss an den Layer nicht wert.

### 23. Minimale persistente Job-Queue (`job`-Tabelle + Worker)

Langsame Seiteneffekte wie Bestell-Mails ([qino/shop/cms.shop.mail/plugin.ts](../../shop/cms.shop.mail/plugin.ts#L62-L65)), PDF-Erzeugung, Webhooks oder AI-Nachbearbeitung blockieren heute entweder den Request oder laufen als ungesicherte Background-Promises, die bei einem Prozess-Neustart verloren gehen.

Vorschlag: eine kleine `job`-Tabelle in Core (oder einem schlanken Modul auf Basis von `cron`) mit Retry, Backoff und einfacher Backend-Uebersicht. Haelt den Request-Pfad dauerhaft leicht, ohne eine externe Queue-Infrastruktur einzufuehren.

### 24. Tenant-Snapshot (Backup & Restore pro `App`)

Mehrere `App`-Instanzen laufen parallel in einer Laufzeit, aber fuer Migrationen, Staging-Klone und Notfall-Restores fehlt ein einheitlicher Snapshot-Befehl pro Tenant.

Vorschlag: ein CLI- und Superuser-Werkzeug, das konsistent Datenbank-Dump und `data/`-Dateien einer `App` exportiert und wieder einspielt (inkl. einfachem Integritaets-Check).

### 25. Postgres-Dialekt-Smoke-Tests

Die taegliche Testsuite laeuft auf SQLite, das extrem nachsichtig castet. Ein grosser Teil der Dialekt-Bugs (`ONLY_FULL_GROUP_BY`, `NaN` in `sql.in`, `ILIKE` auf `uuid`/`jsonb`, `int4`-Overflow, `0000-01-01`, `varchar` ohne Laenge) faellt deshalb erst spaet auf.

Vorschlag: ein kleines Test-Target, das zumindest `core`, `cms`, `fin` und `shop` gegen Postgres (und optional MariaDB/MySQL) laufen laesst.

## Framework-Konventionen

### 6. Assets/CSP deklarativ statt in jedem `init()`

Viele Plugins registrieren in `init()` nur bedingte Frontend-Assets ([qino/module/cms.text/plugin.ts](../../module/cms.text/plugin.ts#L37), [qino/module/cms.filebrowser/plugin.ts](../../module/cms.filebrowser/plugin.ts#L37), [qino/module/cms.image_editor/plugin.ts](../../module/cms.image_editor/plugin.ts#L74), aehnlich die ai-/pexels-Hooks). Analog zur bestehenden `nodeExports`-Konvention ([qino/module/cms/lib/Node.ts](../../module/cms/lib/Node.ts#L136)) koennte ein deklaratives `cms.ready = { minAccess, editmode, scripts, csp }` zentral ausgewertet werden.

Vorbedingung: `minAccess`/`editmode`/`csp` sauber definieren, sonst entsteht eine dritte Halbkonvention.

### 283. `Ctx` mit optionalem HTTP-Teil

Ein `Ctx` wird heute immer aus einem `Request` gebaut ([Ctx.ts](../../module/core/lib/ctx/Ctx.ts#L83)). Arbeit ohne Request (Agents, Jobs) laeuft deshalb ueber `runAs` mit einem internen Request auf `core.url`, ohne Header, Body und IP ([runAs.ts](../../module/core/lib/ctx/runAs.ts)) — ein Kompromiss. Andere Frameworks trennen "wer handelt" (Rails `Current`, Laravel Jobs, Django `user.has_perm`) vom HTTP-Request.

Sauberer: `Ctx` = Identitaet, Session, Settings, Sprache, Log; `ctx.req`/`ctx.res` nur, wenn ein Request da ist. Aufwand: `ctx.req` wird rund 350-mal gelesen, auch indirekt beim Rendern. Erst angehen, wenn der Kompromiss irgendwo drueckt.

### 26. Typisierte Settings-Reads

Persistierte Settings kommen als Strings zurueck ([qino/module/core/lib/SettingItem.ts](../../module/core/lib/SettingItem.ts)). Aufrufer pruefen wiederholt `!!await settings.flag` (`"false"` ist truthy, z.B. [fin.subscription/mod.ts](../../fin/fin.subscription/mod.ts#L245-L247)) oder `Number("")` (`0`, z.B. [map.openstreet/plugin.ts](../../module/cms.cont.map.openstreet/plugin.ts#L20-L23)).

Vorschlag: beim Lesen anhand eines vorhandenen `settingsSchema` koerzieren oder kleine typisierte Accessoren (`.bool()`, `.num()`) direkt am Setting-Item anbieten.

### 27. Async-Cache-Primitiv gegen Poisoned Promises

An mehreren Stellen ([Node.ts](../../module/cms/lib/Node.ts), [shop.ts](../../shop/cms.shop/lib/shop.ts), [iot.virtual/mod.ts](../../iot/iot.virtual/mod.ts), [tesseract.ts](../../module/core/lib/transform/tesseract.ts), [magick.ts](../../module/core/lib/transform/magick.ts)) werden `Map<..., Promise<...>>`-Caches von Hand gebaut — oft ohne Eviction bei Rejection (ein transienter Fehler vergiftet den Cache dauerhaft) oder ohne In-Flight-Deduplikation.

Vorschlag: ein winziger Core-Helfer (z.B. `cachedMap` / `once`) mit automatischem Evict bei Rejection und sauberer `scopeCache`-Anbindung.

### 28. Praefix-Routing statt `async`-`"route"`-Listener auf jedem Request

Viele Module haengen eigene `async`-Listener an `"route"`, `"request-start"` oder `"authenticate"` (z.B. [serviceworker/plugin.ts](../../module/serviceworker/plugin.ts#L21-L24), [oauth_server/plugin.ts](../../module/oauth_server/plugin.ts)). Bei vielen aktiven Modulen zahlt jeder normale Request Dutzende Aufrufe. Verwandt mit #191.

Vorschlag: ein kleiner Praefix-Dispatcher (z.B. `app.route(prefix, fn)` als `Map` ueber das erste Pfadsegment), der den Hotpath in O(1) haelt und `"route"` fuer echte Catch-alls wie das CMS freihaelt.

## Aus nux, noch nicht bewertet

Vier Ideen aus dem Vorgaengerprojekt. Die historische `nux`-Quelle liegt nicht mehr im Workspace —
es geht jeweils um das Konzept, nicht um die alte Implementierung.

### 7. Ein Modul beansprucht einen Request exklusiv

`nux` hatte eine einheitliche Modulkette, bei der das erste Modul mit Rueckgabe den Request uebernimmt. `qino` trennt feste Core-Routen und additive Events; das ist robuster fuer Rendering, aber weniger offen fuer "dieses Modul beantwortet den Request exklusiv" ([qino/module/core/lib/App.ts](../../module/core/lib/App.ts#L162)).

Vorschlag: nicht aus `nux` uebernehmen, aber als kleines optionales `request`-/`route`-Hook-Konzept pruefen, falls Module spaeter eigene Top-Level-Routes beanspruchen sollen.

### 8. UnCDN schreibt transitive Imports um

`qino` rewritet HTML-Importstellen, cached geholte Dateien aber unveraendert ([qino/module/uncdn/plugin.ts](../../module/uncdn/plugin.ts#L80), [qino/module/uncdn/plugin.ts](../../module/uncdn/plugin.ts#L119)). `nux` hatte die Idee, `import ... from "https://..."` in gecachten Modulen rekursiv auf lokale Proxy-URLs umzuschreiben.

Vorschlag: nur als spaetere Offline-/Proxy-Verbesserung pruefen und qinos SSRF-/Fetch-Policy unbedingt behalten.

### 9. `format` treibt Schema-Defaults

`nux` leitete aus Formaten wie `uint16` automatisch Typ, Grenzen und UI/SQL-Details ab. `qino` hat mit `StandardSchema.ts` bereits einen saubereren Ansatz, koennte aber von format-getriebenen Defaults profitieren ([qino/module/core/lib/StandardSchema.ts](../../module/core/lib/StandardSchema.ts#L1)).

Vorschlag: nur als Konzept abgleichen, nicht die alte Implementierung kopieren.

### 10. FK-Spalten erben den Typ vom Parent-PK

`qino` loest Parent-Beziehungen ueber `x-qg-parent` bereits auf ([qino/module/core/lib/db/DbField.ts](../../module/core/lib/db/DbField.ts#L58)), FK-Spalten wiederholen ihren Typ aber teils von Hand ([qino/module/cms.filebrowser/plugin.ts](../../module/cms.filebrowser/plugin.ts#L16)). `nux` hatte hier eine kleine DRY-Idee.

Vorschlag: optional beim Schema-Merge den Typ vom Parent-PK uebernehmen, falls die Child-Spalte keinen eigenen Typ setzt.

## Datenbank

### 13. `DbFile` als `rowClass` der Tabelle `file`

`DbFile` haelt heute mit `vs` einen privaten Snapshot seiner Row und cached sich im `DbFileManager` ([qino/module/core/lib/DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L57)). Die Row-Schicht koennte dasselbe: `db.table("file").rowClass = DbFile` wie bei [Usr](../../module/core/lib/rows.ts#L10). Dann faellt `vs`/`setVs()`/`ensureVs()`/`reload()` und der Manager-Cache weg — Spalten sind Accessoren, die Identity-Map und ihre Invalidierung ueber `table:update-after` bringt `DbTable` mit ([qino/module/core/lib/db/Db.ts](../../module/core/lib/db/Db.ts#L49)). Jeder Schreibweg erreicht dann den Halter von selbst, auch `tableEntriesCopyTo()`.

Nebeneffekt: `bindColumns()` erzwingt saubere Namen ([qino/module/core/lib/db/DbRow.ts](../../module/core/lib/db/DbRow.ts#L37)). Bei `file` kollidieren `access`, `size`, `md5` und `text` — jeweils Spalte (Wert) gegen Methode (wie der Wert entsteht). Und `DbFile extends File` muss weichen, `File` ist aber duenn genug fuer freie Funktionen ueber einem Pfad.

Huerde: die Row-Schicht kennt `tableRef()` nicht, `DbTable` liest immer die Live-Tabelle. Unter einem `dbScope` (Versions-Browsing, spaeter Draftmode) wuerde eine Datei die Live-Row lesen und in die app-weite Identity-Map schreiben, waehrend heute `ensureVs()` ueber die Historien-View liest und der Manager-Cache request-lokal wird. `DbRow` soll dafuer aber nicht komplizierter werden.

Vorschlag: den Scope aus der Row-Schicht heraushalten und stattdessen daran haengen, *welches* `Db`-Objekt man fragt — ein request-lokaler `Db`-View, dessen `table()` an die Views gebundene Tabellen liefert. Alternativ: Row-Objekte bleiben dem Live-Space vorbehalten, historische Sichten bleiben rohe Rows (was sie heute schon sind). Reihenfolge in jedem Fall: erst Scope klaeren, dann `file` als rowClass. Siehe auch [PLAN-row-layer.md](../plans/row-layer.md).

### 278. Extrahierter Dateitext gehoert nicht in die Zeile `file`

`file.text` haelt den extrahierten Text einer Datei als Suchindex ([qino/module/core/lib/DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L326)). Die Spalte liegt in `file`, also traegt jedes `SELECT f.*` sie mit — die Dateiliste im Backend (`LIMIT 1000`), der Filebrowser (`LIMIT 500`) und die CMS-Dateisuche laden den Volltext jeder Zeile, ohne ihn je zu rendern. Deshalb steht `MAX_TEXT` bei 8'000 Zeichen: ein Deckel, damit die Spalte die Listen nicht erdrueckt, kein Deckel, den die Suche braucht. Ein PDF ist nach ein paar Seiten abgeschnitten.

Die Spalten von Hand auszuschreiben statt `f.*` loest es nicht: `file` hat in migrierten Datenbanken Spalten, die in keiner `dbschema.json` stehen — `hpos`/`vpos` werden per `file.get("hpos")` gelesen ([qino/module/cms.image/imageData.ts](../../module/cms.image/imageData.ts#L8)). Eine handgepflegte Liste laesst sie stillschweigend weg, und der Bildausschnitt springt auf 50/50.

Vorschlag: eigene Tabelle fuer den Text, Fulltext-Index dort, Suche per Join. `file.*` wird wieder leicht, der Deckel kann hoch oder ganz weg, und `file.text` bleibt als ungenutzte Altlast stehen.

Offen ist der Schluessel: `file_id` oder `md5`. Der Text haengt am Blob — gleiche Bytes ergeben denselben Text, und `extractText()` bedient heute schon alle Zeilen mit derselben `md5` ([qino/module/core/lib/DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L345)). Das spricht fuer `md5`. Dagegen spricht, dass nicht alles an einer `file`-Zeile blob-weit gilt: `hpos`/`vpos` sind pro Zeile, dasselbe Bild darf zweimal mit verschiedenem Hotspot liegen. Der Text ist der erste Fall, nicht der zweite — aber entschieden ist es nicht.

### 18. `UNIQUE(basis, offset)` auf `qg_setting`

`SettingItem.reader()` legt eine fehlende Row beim Lesen an ([qino/module/core/lib/SettingItem.ts](../../module/core/lib/SettingItem.ts#L18)) — das ist gewollt, denn ohne Row wuerde item.js einen frisch autovivifizierten Branch fuer ein Primitive halten und beim naechsten Write pro Kind eine zweite Zeile einfuegen ([qino/module/core/lib/SettingItem.ts](../../module/core/lib/SettingItem.ts#L33)). Ungeschuetzt ist nur die Gleichzeitigkeit: zwei parallele Reads desselben fehlenden Keys fuegen beide ein, und die Duplikate raeumt hinterher ein Health-Check auf ([qino/module/core/healthChecks.ts](../../module/core/healthChecks.ts#L65)).

Vorschlag: die Eindeutigkeit dort erzwingen, wo sie gilt — `UNIQUE(basis, offset)` auf `qg_setting`, Insert als Upsert. Der Health-Check faellt danach weg. Voraussetzung: bestehende Duplikate einmalig bereinigen, und ein dialektneutraler Upsert-Weg im Db-Treiber.

### 29. Bild-Dimensionen beim Upload in `file` speichern

[cms.image/imageData.ts](../../module/cms.image/imageData.ts#L24-L60) liest Bild-Metadaten (inkl. SVG-Groessen) noch pro Render von Disk.

Vorschlag: Breite und Hoehe einmalig beim Upload/Ersetzen in `file` ablegen, damit `<cms-image>` im Request-Pfad komplett I/O-frei rendert und CLS = 0 garantiert.

### 30. Konvention fuer atomare Claims (`UPDATE`/`DELETE ... WHERE` + `affectedRows`)

Bei einmaligen Tokens, Zuordnungen und Kontingenten ([fin.bank/mod.ts](../../fin/fin.bank/mod.ts#L71-L89), [cms.shop.stock/plugin.ts](../../shop/cms.shop.stock/plugin.ts#L33-L56)) fuehrt Read-then-Write unter Nebenlaeufigkeit zu doppelten Buchungen oder Oversells (`fin.payment.apply()` und `fin.invoice` nutzen das Muster bereits).

Vorschlag: als verbindliche Konvention (und ggf. kleiner Helper) Zustandsuebergaenge und Kontingent-Abbuchungen ueber bedingtes `UPDATE`/`DELETE ... WHERE <bedingung>` mit Pruefung von `affectedRows === 1` abwickeln.

## CMS

### 11. `cmspid`/`lang` auf die kanonische URL umleiten

Eine Page laesst sich ueber `?cmspid=<id>` rendern, unabhaengig davon, welche URL im URL-Mapping auf sie
zeigt. Derselbe Inhalt ist damit unter zwei Adressen erreichbar — die kanonische und die Parameter-Form.

Vorschlag: `cmspid` (und `lang`) als Einstieg behalten, aber auf die gemappte URL weiterleiten, statt
direkt zu rendern. Beruehrt das Backend, das `cmspid` als Arbeitsadresse nutzt.

### 279. Combobox fuer dynamische Listen (z. B. Benutzer)

Auswahllisten laden heute alles vorab: die Benutzerauswahl im Messaging-Panel holt jeden Benutzer
ohne Limit ([qino/module/cms.backend.superuser.messaging/plugin.ts](../../module/cms.backend.superuser.messaging/plugin.ts#L333)).
Bei vielen Benutzern wird das langsam und unbedienbar.

Vorschlag: ein gutes Combobox-Modul, das beim Tippen serverseitig sucht (Tastatur, Screenreader,
Mehrfachauswahl); eventuell in u2 zu realisieren, damit es jeder Konsument nutzen kann.

### 288. Row-Widgets fuer Module ohne eigene Backend-Seite

Adresse ([user.profile](../../module/user.profile/)) und Bild ([user.image](../../module/user.image/))
eines anderen Benutzers sieht und bearbeitet im Backend niemand (ohne fin). Eine Karte in der Benutzer-
Detailansicht erscheint aber nur, wenn das beisteuernde Modul eine eigene Backend-Seite hat — deren
Zugriff ist das Recht ([dashboard.ts](../../module/cms.backend/lib/dashboard.ts#L52)).

Vorschlag: Ohne eigene Seite gilt das Recht der Seite der Detailansicht (hier die Benutzerverwaltung,
wo Namen und Passwoerter schon geaendert werden). Dann je ein `backendRowWidget.usr` in user.profile und
user.image; die Adresse faellt aus der fin.party-Karte weg.

### 280. Fehlerberichte: `unsupported_ua` wird nie gesetzt

Die Spalte `unsupported_ua` von `m_error_report` fuellt kein Server-Code (`bot` wird inzwischen ueber `uaInfo()` gesetzt) — der Balken "oldies" im Fehler-Backend ([qino/module/cms.backend.superuser.error_report/plugin.ts](../../module/cms.backend.superuser.error_report/plugin.ts#L162)) zeigt darum immer 0. Vermutlich beim Port aus PHP verloren gegangen.

Vorschlag: beim Einfuegen in `addReport()` ([qino/module/error_report/plugin.ts](../../module/error_report/plugin.ts#L136)) "zu alter Browser" gegen die Mindestversionen von browserCheck ableiten — oder die Anzeige streichen.

## Zurueckgestellt

Aus ISSUES.md verschoben; die urspruenglichen Issue-Nummern bleiben zur Zuordnung erhalten.
Bewusst zurueckgestellt, aktuell nicht zur Umsetzung vorgesehen.

| Issue | Prio | Grund |
| --- | ---: | --- |
| 288. Init-Modul pro Flexible-Container (frueher `$vars['init-child-module']`) | 8 | Erst wenn gebraucht; heute reicht das App-Setting. Weg: das Layout gibt beim Anlegen `node.cont("foot", { settings: { "default module": "…" } })` mit, die Init in [cms.cont.flexible](../../module/cms.cont.flexible/plugin.ts#L36) liest `node.settings["default module"]()` vor dem App-Setting. Render-Variablen gehen nicht: der Client ueberschreibt sie. |
| 180. CSP `enforce` statt `report only` | 3 | Blockiert von `style=""`- und `onclick=`-Attributen. Report-only laeuft und meldet; der Schritt auf enforce lohnt erst, wenn die Attribute weg sind. |
| 218. childXML ohne Tiefen-/Mengenbegrenzung | 10 | Mittelfristig unwichtig. Die Begrenzung machte `#fromXmlNode` komplizierter, als das Risiko wert ist — `childXML` ist nur ueber (superuser-nahe) Settings editierbar. |
| 45. HSTS erreicht `dbFile`- und statische Responses nicht | 10 | HSTS ist host-weit: eine Antwort armiert die Policy fuer den ganzen Host, jede weitere ist Wiederholung. Kein Loch, nur Ungleichmaessigkeit. |
| 254. Transform-Cache waere fuer generische Quellen nicht inhaltsadressiert | 8 | Der Cache ist heute inhaltsadressiert: jede Quelle ist ein `DbFile`, und dessen Pfad *ist* die md5. Der Mangel betrifft nur hypothetische Quellen mit veraenderlichem Pfad, die es nicht gibt. |
| 221. Node-/File-Suche liefert fertiges HTML mit Inline-Styles | 3 | Die Combobox ist bewusst generisch: sie nimmt beliebiges `html` pro Option. Der Server ist die eine Stelle, die weiss, wie ein Seiten- und wie ein Datei-Treffer aussieht — reine Daten hiessen, dass jede Ansicht beide Formen kennen und verzweigen muss. Ein Bot liest das Markup ohnehin, und `value` steht schon drin. |
| 277. Datei-Volltextsuche faellt ausserhalb MySQL auf `LIKE %s%` zurueck | 4 | Der Full-Scan spielt erst bei sehr vielen Dateien eine Rolle, die schlechteren Treffer aber sofort: der Fallback findet Substrings statt Woerter. Betrifft jede SQLite- und Postgres-Site, also auch die produktive. |
| 40. Superuser-State-Dump ruft Getter auf und zeigt Secrets leicht mit | 8 | Das Modul wird selten installiert und ist dann nur dem Superuser zugaenglich — wer es sieht, darf den Serverzustand ohnehin inspizieren. Die vorgeschlagene Redaction ist ausserdem nicht ohne dump.js-Aenderung baubar. |
| 198. Settings-Cache ist prozesslokal | 8 | Wirkt erst bei mehreren Prozessen auf einer Datenbank. Heute laeuft pro Site genau ein Prozess, und im Code schreibt alles ueber `SettingItem`. |
| 23. UnCDN-Cache hat keine automatische Eviction | 6 | Eviction wurde gebaut und am 2026-09-14 wegen +19 Zeilen / +917 Bytes zurueckgenommen. Wirkt erst, wenn der 50-MB-Deckel voll ist. |
| 51. `DbTable.ensure()` ist read-then-write und nicht atomar | 4 | Gehoert zum Dialekt-Konzept (Upsert pro Dialekt). Die Aufrufer schreiben auf Tabellen mit PK; ein Race endet in einem Fehler, nicht in Duplikaten. |
| 228. Spaltenmetadaten sind MySQL-`SHOW FULL COLUMNS`-Form | 4 | Fundament fuer das Dialekt-Konzept, zusammen mit 277 und 51. Einzeln umgebaut kostet es nur. |
| 11. Locale-Import laeuft bei jedem frischen Modul-Link | 6 | Nur Bootzeit, nicht der Request-Pfad. Zusammen mit 84 anschauen. |
| 84. Locale-Import bleibt N+1 | 6 | Nur Bootzeit; der Import laeuft bereits in einer Transaktion. Zusammen mit 11 anschauen. |
| 197. Request-lokaler Zustand haengt stark an `getCtx()` | 6 | Tests setzen den Kontext schon mit `requestStorage.run`. Eine eigene Scope-API waere ein Umbau ohne konkreten Bedarf. |
| 191. Technische Routen laufen noch durch die volle Request-Initialisierung | 5 | Reine Optimierung; der Vorschlag ist selbst nur ein "pruefen". |
| 144. FileEditor hat keinen Lost-Update-Schutz | 6 | Nur Superuser bzw. signierte Links, das Backup faengt Verluste auf. |
| 184. Passwort-Policy ist nur Mindestlaenge 8 | 5 | Mindestlaenge 8 entspricht NIST 800-63B. Eine Blocklist waere ein Feature, kein Mangel. |
| 10. Admin-Plugins sind funktional gut, aber strukturell breit | 8 | Strukturfrage ohne Fehler; lohnt erst, wenn ein Plugin ohnehin umgebaut wird. |
| 169. `CMS.filter()` mischt zwei Filtersprachen | 7 | API-Stilfrage ohne Laufzeiteffekt; ein klarer Zielentwurf fehlt. |
| 170. Api-Handler sind uneinheitlich typisiert | 7 | Kein Laufzeiteffekt. Zusammen mit 273. |
| 273. `any`-Dichte in `cms/api.ts` und pauschale Lint-Ignores | 7 | Kein Laufzeiteffekt. Zusammen mit 170. |
| 259. Catch-all-Events hebeln die Event-Typisierung aus | 7 | Haengt an der JSR-Grenze (kein Declaration-Merging); eine Loesung ist offen. |
| 131. Draftmode ist geparkt | 5 | Halb fertig: nur die Wahl des Draft-Spaces im Editmode steht, Lese-/Schreib-Routing und der Change-Push fehlen. Erst mit einem konkreten Bedarf fertig bauen. |

### 131. Draftmode ist geparkt

Mit dem Setting `draftmode` sollte der Editmode in Space 1 arbeiten, Besucher sehen Space 0, `publish-node` kopiert Draft nach Live ([draftmode.ts](../../module/cms.versions/draftmode.ts#L8)). [plugin.ts](../../module/cms.versions/plugin.ts#L31) importiert die Datei nicht, solange das Routing fehlt.

Fertig ist nur die Space-Wahl im Editmode (`applyDraftSpace`). Auskommentiert und offen:

- Space-Routing für `table:insert/update/delete-before`
- Feld-Sync zwischen den Spaces für `page`
- space-bewusstes Lesen in `node:construct` / `node:children`
- `node:sql`-Rewrite
- Change-Push: hing am nicht mehr existierenden `serverInterface::after` ([draftmode.ts](../../module/cms.versions/draftmode.ts#L116)), dadurch wird `cms_vers_changed` nie gesetzt; der Client-Teil ist ebenfalls auskommentiert ([draftmode.mjs](../../module/cms.versions/pub/draftmode.mjs#L97)). Wieder anschliessen an den aktuellen Api-Hook oder neu bauen.

Siehe auch FEATURES-IDEAS 13 (`dbScope` und Row-Schicht).

### 198. Settings-Cache ist prozesslokal

`SettingItem` haelt gelesene Settings bis zu 2h im Speicher des Prozesses ([qino/module/core/lib/SettingItem.ts](../../module/core/lib/SettingItem.ts#L11)). Schreibt ein anderer Prozess oder jemand direkt in die Datenbank (zweite Instanz hinter einem Load Balancer, separates CLI-/Cron-Skript, Deploy mit kurz parallel laufenden Prozessen, `sqlite3` von Hand), sieht die laufende Instanz die Aenderung erst nach Ablauf des TTL oder nach einem Neustart.

Vorschlag, sobald qino mit mehreren Prozessen laufen soll: Cache-Invalidierung ueber eine DB-Version, kurzer TTL fuer kritische Settings oder ein explizites Reload-Signal.

### 254. Transform-Cache waere fuer generische Quellen nicht inhaltsadressiert

Der Cache-Key ist Pfad + Dateigroesse + Optionen + Toolchain ([qino/module/core/lib/transform/FileTransformer.ts](../../module/core/lib/transform/FileTransformer.ts#L110)). Das ist in der Praxis inhaltsadressiert, denn der einzige Nutzer ist `DbFile`, und dessen Pfad ist die md5 des Inhalts — andere Bytes, anderer Pfad, anderer Key. Der Transformer ist aber generisch exportiert: eine Quelle mit veraenderlichem Pfad bekaeme bei gleicher Groesse den alten Treffer. `knownMime` beeinflusst die Pipeline und steht ebenfalls nicht im Key.

Solange nur dbfiles transformiert werden, ist das kein reales Problem. Erst ein zweiter Nutzer mit eigenen Pfaden macht es zu einem — dann entweder Content-Hash fuer solche Quellen oder die Inhaltsadressierung als dokumentierte Voraussetzung, plus den effektiven MIME-Typ im Key. Der `DbFile`-Hotpath soll billig bleiben.

### 221. Node-/File-Suche liefert fertiges HTML mit Inline-Styles

`searchNodes()`/`searchFiles()` bauen pro Treffer einen fertigen `html`-String, inklusive Inline-Styles: Eltern-Titel als `<i style="font-size:10px;display:block">` ([qino/module/cms/api-exports.ts](../../module/cms/api-exports.ts#L260)), Thumbnail als `<div style="background:url(...); float:left">` ([qino/module/cms/api-exports.ts](../../module/cms/api-exports.ts#L298)).

Zurueckgestellt, weil der Vertrag so gewollt ist: die Combobox nimmt beliebiges `html` pro Option ([qino/module/core/pub/js/qg/combobox.js](../../module/core/pub/js/qg/combobox.js#L49)) und bleibt damit generisch. Reine Daten wuerden bedeuten, dass jede Ansicht Seiten- und Datei-Treffer getrennt rendert — `rte.js` mischt beide in eine Liste ([qino/module/cms.frontend/pub/inline/rte.js](../../module/cms.frontend/pub/inline/rte.js#L117)). Mehr Code an mehr Stellen fuer wenig Gewinn; als JSON-Endpunkt ist das Markup lesbar und `value` liefert, was ein Aufrufer zum Handeln braucht.

Was bleibt: die `style=""`-Attribute gehoeren zu dem, was 180 (CSP `enforce`) blockiert. Fallen sie dort an, sind es hier zwei Zeilen — Eltern-Titel als `<div><small>`, Thumbnail als `<img width=32 height=32>`. Zusaetzliche Felder neben `html` (`kind`, `path`, `thumb`) waeren jederzeit additiv moeglich, falls ein Konsument doch Daten braucht.

### 277. Datei-Volltextsuche faellt ausserhalb MySQL auf `LIKE %s%` zurueck

Die Suche im extrahierten Dateitext nutzt auf MySQL den Fulltext-Index (`MATCH ... AGAINST`), auf allen anderen Dialekten ein `LIKE %s%`. Drei Stellen: [cms.filebrowser/plugin.ts](../../module/cms.filebrowser/plugin.ts#L67), [cms/api-exports.ts](../../module/cms/api-exports.ts#L278) und die Backend-Liste [cms.backend.superuser.dbfiles/plugin.ts](../../module/cms.backend.superuser.dbfiles/plugin.ts#L97), wo der Fallback auch `f.name` mitnimmt. Der Fallback ist ein Full-Scan und findet nur Substrings, keine Woerter — `MATCH` findet `Rechnung` in `Rechnungen`, `LIKE %Rechnung%` findet `Rechnung` mitten in einem anderen Wort.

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
([core/plugin.ts](../../module/core/plugin.ts#L171)). Statische Dateien antworten vor `Ctx.create()`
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
Mengenlimit und setzt auch `module` ungeprueft ([qino/module/cms/lib/Node.ts](../../module/cms/lib/Node.ts#L625)).

Umgesetzt und am 2026-08-19 wieder verworfen: ein durch die Rekursion gereichtes Budget plus
Tiefenzaehler. Funktionierte, war aber mehr Maschinerie, als der Fall verlangt.

**Idee dazu (2026-08-19):** eine eigene Spalte `child_template` statt eines Schluessels in
`settings`. Schreiben darf sie, wer auf dem Node access 3 hat — dieselbe Achse wie ueberall, nur
eine Stufe hoeher als die 2, mit der `settings` offen steht. Damit waere die Frage nach Grenzen
weitgehend erledigt: wer die Vorlage setzen darf, darf den Baum ohnehin bauen.

### 180. CSP `enforce` statt `report only`

`report only` ist Default und aktiv: der Header wird gesetzt, Inline-Scripts und -Styles bekommen
ihre Hashes ([core/plugin.ts](../../module/core/plugin.ts#L69), [core/plugin.ts](../../module/core/plugin.ts#L205)),
Verstoesse landen ueber `report-to`/`report-uri` im `error_report`-Modul
([error_report/plugin.ts](../../module/error_report/plugin.ts#L64)).

Offen ist nur `enforce`. Blocker: die `style=""`-Attribute (Hashes decken sie nicht ab, dafuer
braeuchte es `'unsafe-hashes'`) und die verbleibenden `onclick=`-Attribute im Backend.

### 271. Lange Parameterlisten statt Optionen-Objekte

**Zu ueberlegen:** die verbleibenden Stellen aus Issue 271 bei Bedarf auf Optionen-Objekte
umstellen; vorerst unveraendert lassen.

- [Session-Konstruktor](../../module/core/lib/SessionManager.ts#L29): `new Session(db, id, token, data, isNew)`.

### 23. UnCDN-Cache hat keine automatische Eviction

Ist der Deckel erreicht (`maxCacheBytes`, default 50 MB), antwortet jeder weitere Miss mit
507 "Cache full" ([uncdn/plugin.ts](../../module/uncdn/plugin.ts#L70)) — dauerhaft, denn nichts
raeumt von selbst auf. Es gibt zwar einen Cleanup, der `app.dir + "cache/"` samt uncdn-Unterordner
nach `atime` aelter als zwei Tage durchgeht ([healthChecks.ts](../../module/core/healthChecks.ts#L254)),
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

### 51. `DbTable.ensure()` ist read-then-write und nicht atomar

`ensure()` macht erst ein `SELECT`, danach `update()` oder `insert()` ([qino/module/core/lib/db/DbTable.ts](../../module/core/lib/db/DbTable.ts#L190)). Unter Parallelitaet koennen zwei Requests denselben fehlenden Datensatz gleichzeitig sehen und beide inserten, sofern kein passender Unique-Index existiert.

Vorschlag: langfristig dialektfaehiges Upsert im Treiber (`ON DUPLICATE`, `ON CONFLICT`, SQLite `ON CONFLICT`) und `ensure()` darauf aufbauen.

### 228. Spaltenmetadaten sind MySQL-`SHOW FULL COLUMNS`-Form

`Db.columns()` definiert Spaltenmetadaten explizit in MySQL-Form ([qino/module/core/lib/db/Db.ts](../../module/core/lib/db/Db.ts#L108)); `DbField` parst `Type`-Strings per Regex und prueft `Null === "YES"`, `Key === "PRI"`, `Extra === "auto_increment"` ([qino/module/core/lib/db/DbField.ts](../../module/core/lib/db/DbField.ts#L20)). SQLite-/Postgres-Treiber muessen MySQL-Ausgabe emulieren.

Vorschlag: neutraler Spalten-Deskriptor (`{type, length, nullable, primary, autoIncrement, default}`), den jeder Treiber liefert. Fundament fuer das Dialekt-Konzept; haengt mit 52/54/106 zusammen.

### 11. Locale-Import laeuft bei jedem frischen Modul-Link

`#linkOne()` importiert bei jedem frischen Modul-Link die Locale-Dateien; bei einem neuen App-Boot damit erneut. Bereits gelinkte Module werden bei erneutem `init()` inzwischen uebersprungen ([ModuleManager.ts](../../module/core/lib/ModuleManager.ts#L218)). `#loadLocales()` liest JSON und schreibt ohne Inhaltsvergleich ueber `LangManager.import()` in `smalltext` ([ModuleManager.ts](../../module/core/lib/ModuleManager.ts#L378)).

Vorschlag: Locale-Import checksum-basiert machen oder im Dev-Modus aggressiver, im Prod-Modus sparsamer. Das wuerde Bootzeit und unnoetige DB-Reads reduzieren, ohne die Modul-Konvention zu aendern.

### 84. Locale-Import schreibt noch einzeln

`LangManager.import()` laedt vorhandene Eintraege inzwischen gesammelt in einem `SELECT ... LEFT JOIN` und ueberspringt Writes, wenn nichts fehlt ([LangManager.ts](../../module/core/lib/LangManager.ts#L184)). Fehlende Eintraege werden in der Transaktion aber noch einzeln eingefuegt (`INSERT` pro Eintrag).

Vorschlag: fehlende Writes batchen oder einen dialektfaehigen Upsert nutzen. Die Transaktion allein ersetzt keinen atomaren Upsert bei parallelen Importen.

### 197. Request-lokaler Zustand haengt stark an `getCtx()`

`Ctx` nutzt AsyncLocalStorage, und mehrere Manager-Funktionen brauchen implizit einen laufenden Request ([qino/module/core/lib/ctx/Ctx.ts](../../module/core/lib/ctx/Ctx.ts#L116), [qino/module/core/lib/DbTextManager.ts](../../module/core/lib/DbTextManager.ts#L78), [qino/module/core/lib/DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L181)).

Vorschlag: explizites `app.runScope(fn)` fuer Request/Cron/Test-Kontexte pruefen, damit Nicht-HTTP-Pfade sauberer werden.

### 191. Technische Routen laufen noch durch die volle Request-Initialisierung

Statische Dateien koennen frueh bedient werden, aber `dbFile` und `api` laufen nach `initRequest()` durch Client/Session/Auth/Settings/Lang/Log ([qino/module/core/lib/App.ts](../../module/core/lib/App.ts#L153), [qino/module/core/lib/App.ts](../../module/core/lib/App.ts#L165), [qino/module/core/lib/App.ts](../../module/core/lib/App.ts#L170)). `favicon.ico` laeuft seit 2026-08-12 zusaetzlich durch den ganzen Render — bewusst in Kauf genommen, damit der Pfad ueberhaupt von einem Modul bedienbar wird (siehe 243).

Vorschlag: fuer wirklich technische Pfade eine leichte Vorroute oder abgestufte Init-Pipeline pruefen.

### 144. FileEditor hat keinen Lost-Update-Schutz

Der Editor liest Dateiinhalt und rendert ihn ohne Version/Hash in die Seite ([qino/module/fileEditor/view/codemirror.ts](../../module/fileEditor/view/codemirror.ts#L62), [qino/module/fileEditor/view/codemirror.ts](../../module/fileEditor/view/codemirror.ts#L71)). Beim Speichern wird nur ein Backup angelegt und dann direkt geschrieben ([qino/module/fileEditor/plugin.ts](../../module/fileEditor/plugin.ts#L12), [qino/module/fileEditor/plugin.ts](../../module/fileEditor/plugin.ts#L16)). Zwei offene Tabs oder zwei User koennen sich dadurch gegenseitig still ueberschreiben.

Vorschlag: `mtime` oder Content-Hash beim Rendern mitschicken und beim Save vergleichen. Bei Konflikt nicht schreiben, sondern Diff/Reload anbieten. Der bestehende Backup ist gut als Rettungsnetz, aber kein Konflikt-Signal.

### 184. Passwort-Policy ist nur Mindestlaenge 8

Die Passwort-Aenderung prueft nur `length < 8` ([qino/module/core/api.ts](../../module/core/api.ts#L60), [qino/module/core/api.ts](../../module/core/api.ts#L70)). Fuer ein CMS mit Backend-Accounts ist das eine sehr kleine zentrale Policy.

Vorschlag: eine erweiterbare Passwort-Policy an zentraler Stelle, z.B. Mindestlaenge, optionale Blocklist und spaeter Kontext fuer Admin-/Normaluser.

### 10. Admin-Plugins sind funktional gut, aber strukturell breit

Mehrere Backend-Plugins sind inzwischen 10-20KB Einzeldateien, z.B. Request-Log ([qino/module/cms.backend.superuser.requests/plugin.ts](../../module/cms.backend.superuser.requests/plugin.ts)) und Error-Report ([qino/module/cms.backend.superuser.error_report/plugin.ts](../../module/cms.backend.superuser.error_report/plugin.ts#L32)). Sie mischen Action-Handling, Query-Bau, Rendering und kleine View-Helpers.

Vorschlag: ohne Framework und ohne neue Architektur pro grossem Plugin drei lokale Dateien:

- `actions.ts` fuer mutations aus `vars`,
- `queries.ts` fuer SQL/Filter,
- `view.ts` oder `render.ts` fuer HTML.

Das passt zur vorhandenen Kompaktheit, macht Reviews aber viel leichter.

### 169. `CMS.filter()` mischt zwei Filtersprachen

`CMS.filter()` akzeptiert sowohl Options-Objekte als auch Tags-Arrays mit eigener Semantik ([qino/module/cms/lib/CMS.ts](../../module/cms/lib/CMS.ts#L92), [qino/module/cms/lib/CMS.ts](../../module/cms/lib/CMS.ts#L127)). Beim Lesen der Aufrufer ist dadurch schwer sichtbar, welche Regeln gerade greifen.

Vorschlag: Tags als benannte Presets im Options-Objekt modellieren oder zwei Methoden anbieten.

### 170. Api-Handler sind uneinheitlich typisiert

Viele CMS-Api-Handler nutzen `any`, obwohl direkt daneben Schemas stehen; andere Handler typisieren einzelne Parameter ([qino/module/cms/api.ts](../../module/cms/api.ts#L101)). Das ist kein Laufzeitfehler, aber als API-Kontrakt unscharf.

Vorschlag: kurzfristig einheitlich bleiben, langfristig einen `defineRoute`-/Schema-Typ-Helfer pruefen.

### 273. `any`-Dichte in `cms/api.ts` und pauschale Lint-Ignores

[cms/api.ts](../../module/cms/api.ts#L1) ist ein Ausreisser (47 Zeilen mit `any`, Stand 2026-09-09); 95 TypeScript-Dateien unter `qino/module` tragen ein pauschales `deno-lint-ignore-file no-explicit-any`. Ueberschneidet sich mit Issue 170 (Api-Handler-Typisierung).

### 259. Catch-all-Events hebeln die Event-Typisierung aus

`AppEvents` und `DbEvents` erlauben jeden Namen mit breiten Payloads ([qino/module/core/lib/AppEvents.ts](../../module/core/lib/AppEvents.ts), [qino/module/core/lib/db/DbEvents.ts](../../module/core/lib/db/DbEvents.ts)): deklarierte Events sind typisiert, undeklarierte Namen fallen auf `any` zurueck (`EventsOf` in [Emitter.ts](../../module/core/lib/Emitter.ts)). Damit bleiben Tippfehler und falsche Payloads trotz der sonst typisierten Core-Events gueltig. Der Code dokumentiert als Grund, dass JSR Declaration-Merging aus Modulen nicht erlaubt.

Vorschlag: Core-Events strikt halten und erweiterbare Modulevents ueber einen bewusst untypisierten separaten Kanal oder modul-lokale typisierte Emitter fuehren. Dabei Eventnamen und Payload-Bezeichnungen vereinheitlichen.

Unschoene Eventnamen (Konvention `bereich:ding-verb`, kebab-case; `-before`/`-after` fuer Zeitpunkte eines Ablaufs, Fakten ohne Suffix):

- `html-ready` → `html-render-before`: feuert bevor das Dokument serialisiert wird ([App.ts](../../module/core/lib/App.ts))
- `respond` / `response-ready` → `response-before` / `response-send-before`: das Paar ist kaum unterscheidbar
- `node:construct` → `node:load`: PHP-Erbe, gemeint ist "Zeile geladen" ([Node.ts](../../module/cms/lib/Node.ts))
- `vers:createSpace` → `vers:space-create`: einziges camelCase ([Spaces.ts](../../module/cms.versions/lib/Spaces.ts))
- `currency:rates` → `currency:rates-update`: sagt nicht, was passiert ist ([rates.ts](../../module/locale.currency/lib/rates.ts))
