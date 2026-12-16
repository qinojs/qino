# Security-Review: Qino-Module

Stand 2026-09-29: Die bestehenden Befunde wurden anhand ihrer betroffenen Codepfade aktualisiert. Das ursprüngliche Review umfasste `core` (Request-Pfad, Auth, Session, Grants, dbFile, Transform, API), `cms`, `auth.*`, `oauth_server`, `mcp`, `security`, `fileEditor`, `uncdn`, `shorturl`, `ticket`, `cms.cont.password_reset`, `cms.cont.html`, `cms.text`, `cms.versions`, `cms.frontend`. Nur Neues — nichts aus [ISSUES.md](issues.md) oder [FEATURES-IDEAS.md](ideas.md#zurueckgestellt), nichts gegen getroffene Entscheidungen (#122, keine JWKS-Prüfung, Zugriff = Nutzung).

> **Wichtig:** Die Befunde sind aus dem Code abgeleitet; ein Angriff wurde nicht reproduziert. Vor einer Umsetzung Code-Link, Reproduzierbarkeit und gewünschtes Verhalten bestätigen. Erledigtes wird gelöscht, nicht als „done“ markiert.

Die Befunde C1–C3 stammen aus einem weiteren statischen Review der Qino-Revision `b002d3803203cb54a188aaaf8608b2e5d615ccfe`. Schwerpunkt waren Request-Pfad, Sessions, API-Guards, CMS-API und Node-Zugriff, Dateiauslieferung, Benutzerverwaltung und OAuth-Server. Der Review war kein vollständiger Audit; zwei Durchläufe brachen wegen eines Nutzungslimits ab. Die Hinweise wurden danach am Code geprüft.

Die Befunde A1–A9 stammen aus einem statischen Scan der Revision `f3f81566660ebd5de1a011fb4870493a41a3c2f7` (früher `ISSUES-SECURITY2.md`; dessen Funde zu Kontosperre, OAuth-Einlösung und Domain-Monitor stehen unter C1, C3 und Issue 256). Am 2026-10-20 am Code nachgeprüft: alle noch offen.

Die Befunde N1–N15 stammen aus einem Durchgang vom 2026-11-05 auf der Revision `a0503d98`, Schwerpunkt: was das ursprüngliche Review nicht umfasste (`fin`, `shp3`, `ai.*`, `sandbox`, `messaging.*`, `cms.cont.dbtable`, Formulare, XSS-Senken). Kein vollständiger Audit: `cms-legacy`, iot-Adapter, `social.*` und Client-JS nur per Grep auf Senken, `oauth_server` und `mcp` nur überflogen. Anders als oben ist bei einigen vermerkt, was gegen eine App mit SQLite im Speicher getestet wurde; der Rest ist aus dem Code abgeleitet. Die Einstufung von N1–N3 setzt voraus, dass Schreibrecht gegenüber Superuser eine Sicherheitsgrenze ist; das ist noch zu entscheiden (siehe N1).

Die Befunde M1–M5 stammen aus einem Durchgang vom 2026-11-10 (Schwerpunkt: neu seit `a0503d98`, vor allem `shop/`, `browser`, `pdf`, Zahlungsanbieter). Was dort ausserhalb des Core lag, ist umgesetzt; hier steht, was eine Entscheidung braucht.

Die Befunde G6b–G7h stammen aus einem Gemini-Durchgang (2026-12, zusammengeführt aus `ISSUES-GEMINI.md`).

| # | Befund | Schwere | Wer kann es |
| --- | --- | --- | --- |
| S3 | Passwort-Reset beendet API-Keys und OAuth-Tokens nicht, Passwort-Änderung gar nichts | mittel | wer einmal Zugang hatte |
| S8 | ImageMagick wählt Decoder für Uploads ohne erzwungenes Format | offen | Editoren, indirekt anonym; abhängig von der ImageMagick-Policy |
| S16 | OAuth-Server: offene Registrierung, volle Rechte und kein erzwungener Frame-Schutz der Consent-Seite | niedrig | registrierter Client + Phishing; Framing bei passender Cookie-Site |
| S17 | Seitenbaum zeigt jedem User URL, Name und Zeitfenster gesperrter Nodes | niedrig, falls diese Daten vertraulich sein sollen | eingeloggte User |
| C2 | Generische Schreib-APIs loggen Geheimnisse im Klartext | mittel | Zugriff auf Request-Logs oder deren Backups |
| A2 | Template-Referenzen `node=<id>` umgehen die Rechte des Zielknotens | mittel | Editoren eines Knotens |
| A3 | Backend-Panels schreiben beim Rendern schon mit Leserecht | mittel | Leser der betroffenen Panels |
| A5 | Neue Messaging-Empfänger werden ohne frischen Nachweis zum OTP-Faktor | mittel | wer eine Session hat |
| A6 | Entzogene Gruppen gelten weiter (gecachte `usr.grps()`) | niedrig | User mit entzogener Gruppe |
| N1 | Editor wird Superuser über `cms.cont.dbtable` | hoch | Editoren eines Knotens |
| N2 | Editor legt sich jedes Backend-Panel als eigenen Inhalt an | hoch | Editoren eines Knotens |
| N3 | Schreibrecht führt zu JavaScript im App-Origin | hoch | Editoren eines Knotens |
| N4 | Jeder eingeloggte User verändert fremde KI-Agenten | hoch, wo `ai.agent` läuft | eingeloggte User |
| N5 | Agenten-Suche zeigt Nachrichten fremder Sessions | mittel | eingeloggte User; braucht Embedding-Collection |
| N6 | Neue dbtable-Felder sind standardmässig editierbar, auch für Besucher | mittel | anonym, auf öffentlichen Listen |
| N7 | dbtable-Typ `html` gibt ungefiltert aus | mittel | wer das Feld bearbeiten darf |
| N8 | Node-Settings sind für jeden Leser offen | mittel | anonym, auf öffentlichen Knoten |
| N9 | Web-Push nimmt anonym jeden Endpoint und jeden Kanal an | mittel | anonym |
| N10 | SMS- und Mail-Verifizierung ist nur pro Adresse begrenzt | mittel | eingeloggte User |
| N11 | Guthaben lässt sich auf MySQL und Postgres doppelt ausgeben | niedrig | User mit Guthaben, parallele Requests |
| N12 | Offener Redirect über `return` beim Bezahlen | niedrig | User mit einer Rechnung |
| N13 | `set_grp` im Benutzer-Panel umgeht `canManageMembers` | niedrig | Zugriff aufs Benutzer-Panel |
| N14 | Bestellbestätigung geht ungeprüft und unbegrenzt an `bill_email` | niedrig | anonym |
| N15 | SEO-Cache pro gefälschtem Host | niedrig, solange `core.hosts` leer ist | anonym |
| M1 | KI-, Web- und Browser-API ohne Budget pro User | mittel | eingeloggte User, mit `auto_create` jeder mit einem Google-Konto |
| M2 | IoT-Blöcke umgehen die Superuser-Regel der IoT-API | wie N2 | Editoren eines Knotens |
| M3 | WebAuthn nimmt jede Subdomain von `rpId` als Origin | niedrig | wer eine Subdomain kontrolliert, bei leerem `core.hosts` |
| M4 | Zustimmung zu den AGB nur im Browser geprüft | niedrig | anonym |
| M5 | 404-Tracking schreibt ohne Limit | niedrig | anonym |
| K1 | App-Schlüssel `core._secret` liegt in der DB | mittel | Zugriff auf DB oder Backup |
| G6b | `wp.redirects`: `is_regex` ohne ReDoS-Schutz | niedrig | Superuser (Regex-Eingabe) |
| G6d | `cms.cont.wp.register`: unverifizierte E-Mail direkt in `usr_contact` & case-sensitiver Username-Check | mittel | anonym (Registrierung) |
| G6e | `wp.backend_ux`: Quick-Jump-Suche zeigt Seiten ohne Rechteprüfung | mittel | jeder `backendUser` |
| G6f | `cms.backend.system.wp_backup`: `SKIP_TABLES`-Denylist übersieht Geheimnisse anderer Module | hoch | Zugriff auf `wp_backup` |
| G6g | `cms.backend.cms.wp_posts`: Quick Draft schreibt `vars.body` unescaped in `<p>` | mittel | Editor im `wp_posts`-Panel |
| G6h | `fin.payment.stripe`: Webhook prüft `t`-Timestamp nicht auf Vorhandensein / Replay-Fenster | mittel | extern (Webhook) |
| G6i | `wp.seo`: `html-ready` injiziert Custom-HTML/-CSS/-JS auch auf Nicht-CMS-Seiten (`/authorize` u. a.) | mittel | Admin-Config wirkt auf Auth-Seiten |
| G6j | `wp.backend_ux`: Quick-Jump-Suche listet alle `usr.username` (inkl. Superuser) | mittel | jeder `backendUser` |
| G6k | `auth.oauth`: `jwtPayload()` ohne `try/catch` & `exp` nicht verpflichtend | mittel | IdP / Token-Antwort |
| G6l | `auth.webauthn` & `stepUpDialog.js`: Übersetzung unescaped in `innerHTML` | niedrig | wer Übersetzungen bearbeitet |
| G6m | `calendar/ics.ts`: Keine CR/LF-Bereinigung in `ORGANIZER`, `UID`, `URL`, `IMAGE` | niedrig | Editoren von Kalenderdaten |
| G6n | `cms.cont.wp.blog`: Feed-Endpunkt (`?wp_feed=json\|rss`) prüft `node.isReadable()` nicht | mittel | anonym |
| G6o | `wp`-Backend-Panels ändern beliebige Zielseiten ohne `target.access()`-Prüfung | hoch | Zugriff auf `wp_posts` / `wp_seo_audit` / `wp_translations` |
| G6p | `cms.backend.cms.wp_redirects`: `add_rule` validiert URL-Schema von `target` nicht | mittel | Zugriff auf `wp_redirects` |
| G6q | `wp.consent`: `api.record.post` schreibt unbegrenzt anonym in `wp_consent_log` | niedrig | anonym |
| G6r | `wp.customizer`: `html-ready` auf Nicht-CMS-Seiten & `PRESETS[presetKey]` ohne `Object.hasOwn` | niedrig | wie G6i |
| G6s | `fin.invoice`: `internal_note` über Kunden-API (`Access.USER`) offengelegt | mittel | eingeloggte Kunden |
| G6t | `oauth_server`: Newline-Injection in `validRedirectUri()` umgeht HTTPS-/Loopback-Prüfung | hoch | Client-Registrierung |
| G6u | `ops/cms.backend.hosting.backup`: INI- & `.env`-Newline-Injection im Root-Backup-Helper | hoch | Admin / Backup-Konfiguration |
| G6v | `wp.redirects`: Open Redirect durch Capture-Substitution (`$1..$n`) | mittel | anonym (bei passenden Regeln) |
| G6w | `wp.taxonomy`: Öffentliche Related-API gibt private/Entwurfs-Seiten-IDs preis | mittel | anonym |
| G6x | `wp.workflow`: `pending_review`-Seiten für eingeloggte Nicht-Editoren lesbar | mittel | eingeloggte User |
| G6y | `cms.filebrowser`: `api.search.get` leakt Titel/IDs privater Seiten bei geteilten Dateien | mittel | User mit Dateizugriff |
| G6z | `cms.cont.search`: Breadcrumb rendert Vorfahren-Seiten ohne `isReadable()`-Prüfung | niedrig | anonym / Leser |
| G7a | `cms.frontend`: `api.feedback` offen für jeden `Access.USER` ohne Edit-Recht & Rate-Limit | mittel | eingeloggte User |
| G7b | `fin.invoice`: Entwurfs-Dateien über `dbFile:access-fallback` abrufbar | mittel | betroffener Kunde |
| G7c | `cms.backend.fin.invoice`: Unescaped `e.message` in un-sandboxed `<iframe srcdoc>` | mittel | Backend-Ansicht |
| G7d | `cms.backend.superuser.shorturl` & `newsletter`: `<a href>` ohne URL-Schema-Prüfung | mittel | wer URLs anlegt |
| G7e | `cms.cont.wp.darkmode` & `wp.consent`: `html-ready` injiziert auf Nicht-CMS-Seiten | niedrig | wie G6i/G6r |
| G7f | `auth.backup_codes`, `auth.otp`, `auth.totp`: Unescaped `t` in `stepup.js` | niedrig | wie G6l |
| G7g | `cms.versions`: `publish-node` erlaubt beliebigen Editoren unbegrenzte permanente SQL-Views | mittel | Editor einer einzelnen Seite |
| G7h | Browser-XSS über unescaped `innerHTML` in Panel-Tree, SQL-Autocomplete & `my.*`-Übersetzungen | mittel | Editoren / DB-Namen / Übersetzungen |

### S3. Passwort-Reset beendet API-Keys und OAuth-Tokens nicht, Passwort-Änderung gar nichts

Der Reset meldet Sessions und Remember-me-Geräte ab ([cms.cont.password_reset/plugin.ts](../../module/cms.cont.password_reset/plugin.ts#L16)), aber API-Keys und OAuth-Tokens (Refresh 30 Tage) bleiben gültig. Passwort ändern im Konto ([core/api.ts](../../module/core/api.ts#L99)) oder durch einen Admin ([cms.backend.users/nodeApi.ts](../../module/cms.backend.users/nodeApi.ts#L75)) beendet gar nichts.

Vorschlag: `logoutEverywhere(app, usrId, { keep?: Ctx, credentials?: boolean })` in [login.ts](../../module/core/lib/auth/login.ts) neben `logout()`. Beendet Sessions und Remember-me (ausser `keep`) und feuert `auth:logout` `{ usrId, credentials }`; bei `credentials` löschen `auth.api_keys` und `oauth_server` ihre Keys/Tokens. Das Passwort setzt weiterhin der Aufrufer (der Rehash beim Login darf nicht abmelden). Reset und Admin rufen mit `credentials: true`, die Konto-Änderung mit `keep: ctx`.

### S8. ImageMagick wählt Decoder für Uploads ohne erzwungenes Format

`magick.run()`/`identify()` bekommen den gespeicherten Dateipfad ohne Format-Präfix ([magick.ts](../../module/core/lib/transform/magick.ts#L57), [magick.ts](../../module/core/lib/transform/magick.ts#L72)). Der MIME-Typ des Uploads wird vom Client übernommen ([DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L284)) und entscheidet, ob etwa die Bildtransformation läuft ([imageResize.ts](../../module/core/lib/transform/transformers/imageResize.ts#L15)). ImageMagick bestimmt das Eingabeformat dann selbst. Ob sich damit ein gefährlicher Decoder erreichen lässt, hängt von der installierten ImageMagick-Version und ihrer Policy ab; ein konkreter Angriff ist nicht nachgewiesen.

Prüfen: eine Datei mit abweichendem deklariertem MIME-Typ über einen echten Upload transformieren und die aktiven ImageMagick-Coder und die Policy prüfen. Falls unerwünschte Coder erreichbar sind, Eingabeformate begrenzen und eine passende Policy erzwingen.

### S16. OAuth-Server: offene Registrierung, volle Rechte und kein erzwungener Frame-Schutz der Consent-Seite

`dynamicRegistration` ist per Default an ([oauth_server/plugin.ts](../../module/oauth_server/plugin.ts#L13)); jeder kann einen Client mit beliebigem Namen und zulässiger Redirect-URL registrieren ([mod.ts](../../module/oauth_server/mod.ts#L134)). Ein bewilligtes Token hat alle Rechte des Users, was die Consent-Seite ausdrücklich sagt ([mod.ts](../../module/oauth_server/mod.ts#L120), [view.ts](../../module/oauth_server/lib/view.ts#L39)). Das ermöglicht Phishing für Superuser-Tokens mit 30 Tagen Refresh, falls ein Superuser zustimmt. `frame-ancestors 'self'` ist inzwischen im Core vorgesehen ([ResCsp.ts](../../module/core/lib/ctx/ResCsp.ts#L21)), wird standardmäßig aber nur als Report-Only-CSP gesendet ([plugin.ts](../../module/core/plugin.ts#L67), [plugin.ts](../../module/core/plugin.ts#L230)); die OAuth-Seite setzt kein `X-Frame-Options`. Bei fremden Sites begrenzt `SameSite=Lax` das Clickjacking, bei einer angreiferkontrollierten Subdomain derselben Site nicht zwingend.

Vorschlag: Frame-Schutz für die Consent-Seite erzwingen. Ob offene Registrierung und volle User-Rechte zulässig sind, als OAuth-Vertrauensmodell entscheiden; erst daraus folgen Änderungen an Registrierung oder Token-Rechten.

### S17. Seitenbaum zeigt jedem User URL, Name und Zeitfenster gesperrter Nodes

`GET /api/cms/tree` braucht nur `Access.USER` und listet mit `access: 0` alle Nodes ([api-exports.ts](../../module/cms/api-exports.ts#L59)). `nodeToJson()` verbirgt nur den Titel; `url`, `name`, `module` und `onlineStart/End` gehen mit ([api-exports.ts](../../module/cms/api-exports.ts#L10)). Ein normaler User sieht so Struktur und URLs geschützter Bereiche.

Falls diese Metadaten vertraulich sein sollen: für Nodes ohne Zugriff nur `id`, `numChildren` und `myaccess` liefern. Die bisherige Baumansicht zeigt solche Nodes absichtlich an; nur der Titel wird maskiert.

### C2. Generische Schreib-APIs loggen Geheimnisse im Klartext

*CWE-532, statisch sicher.*

`initLog()` maskiert nur anhand des JSON-Schlüssels: `pw` wird erkannt, `value` nicht; der Body landet in `log.post` ([init.ts](../../module/core/lib/ctx/init.ts#L42), [init.ts](../../module/core/lib/ctx/init.ts#L63)). Die Benutzerverwaltung sendet `{ save, name, value }` ([main.js](../../module/cms.backend.users/pub/main.js#L67)) — beim Passwort steht also `name: "pw"`, das Passwort aber in `value`. Gehasht wird erst im Handler ([nodeApi.ts](../../module/cms.backend.users/nodeApi.ts#L75)), geloggt schon vorher ([App.ts](../../module/core/lib/App.ts#L168)).

Gleiches gilt für Geheimnisse, die per `PUT /api/core/settings/:path*` als `{ value }` gesetzt werden ([api.ts](../../module/core/api.ts#L137)). Der Log-Viewer zeigt die POST-Daten an ([plugin.ts](../../module/cms.backend.superuser.requests.log/plugin.ts#L110)). Wer Logs oder Backups hat, bekommt so Klartext-Passwörter und Geheimnisse.

Einschränkung: Logs sind nicht öffentlich; normale Requests mit Feld `pw` werden maskiert. Kein Duplikat von Issue 187.

**Vorschlag:** nur freigegebene Felder loggen oder je Route/Schema maskieren; bei generischen Updates `name` bzw. den Settings-Pfad für die Einstufung von `value` berücksichtigen. Bestehende Logs und Backups bereinigen, betroffene Geheimnisse ggf. rotieren.

**Test:** im Benutzereditor ein Testpasswort und per Settings-API ein Testgeheimnis setzen → beides darf in `log.post` nicht auftauchen. Auch fehlgeschlagene Versuche prüfen (geloggt wird vor dem Handler).

### A2. Template-Referenzen `node=<id>` umgehen die Rechte des Zielknotens

`resolveNodeSpec()` löst eine numerische ID ohne Rechteprüfung auf ([cms.templateParser/render.ts](../../module/cms.templateParser/render.ts#L68)). Text, Titel, Bild und Inhalte des fremden Knotens werden gelesen, fehlende Texte angelegt und Inhalte darunter eingefügt. Wer einen Knoten mit Template editieren darf, liest damit private Knoten und schreibt in sie.

Vorschlag: für fremde Knoten `isReadable()` vor dem Lesen und `access() >= 2` vor dem Anlegen; gleich für text/link/image/cont.

### A3. Backend-Panels schreiben beim Rendern schon mit Leserecht

Mehrere Panels schreiben in `render()` und prüfen nur Lesbarkeit und CSRF:

- Access Rules: Modul-Rechte, Gruppen-Caps und Overrides ([plugin.ts](../../module/cms.backend.cms.accessRules/plugin.ts#L61)) — ein Leser kann seiner eigenen Gruppe Rechte geben.
- Redirects anlegen/ändern/löschen ([plugin.ts](../../module/cms.backend.cms.redirects/plugin.ts#L26)).
- Benutzer anlegen ([plugin.ts](../../module/cms.backend.users/plugin.ts#L30)), Gruppen anlegen ([plugin.ts](../../module/cms.backend.groups/plugin.ts#L34)).
- Domains in den Domain-Monitor aufnehmen ([render.ts](../../ops/cms.backend.domain_monitor/render.ts#L527)).

Vorschlag: vor jedem Schreiben `node.access() >= 2`, oder die Writes in die `nodeApi` verschieben und `render()` lesend halten (passt zu [api-first.md](../plans/api-first.md) Punkt 1).

### A5. Neue Messaging-Empfänger werden ohne frischen Nachweis zum OTP-Faktor

Web-Push-Abo ([messaging.webpush/plugin.ts](../../module/messaging.webpush/plugin.ts#L45-L58)) lässt sich noch mit der Session allein verknüpfen (`messaging.sms` und `messaging.telegram` verlangen inzwischen `requireStepUp: true`). Mit `auth.otp` ist ein Code an diesen neuen Empfänger danach ein frischer Step-up ([auth.otp/mod.ts](../../module/auth.otp/mod.ts#L11)) — er erlaubt Passwortwechsel oder API-Keys. Eine gestohlene, aber nicht frische Session wird so voll.

Vorschlag: neuen Empfänger nur mit frischem Nachweis eines bisherigen Faktors verknüpfen, oder erst dann als Login-Faktor werten.

### A6. Entzogene Gruppen gelten weiter (gecachte `usr.grps()`)

`Usr.grps()` merkt sich die Gruppen in der Row ([rows.ts](../../module/core/lib/rows.ts#L35)); die Row lebt in der app-weiten Identity-Map. Das Entfernen aus `usr_grp` ([cms.backend.users/nodeApi.ts](../../module/cms.backend.users/nodeApi.ts#L81)) leert den Cache nicht, die CMS-Rechte nutzen ihn weiter ([Node.ts](../../module/cms/lib/Node.ts#L146)).

Vorschlag: Cache bei `usr_grp`-Änderungen verwerfen oder pro Request laden.

### N1. Editor wird Superuser über `cms.cont.dbtable`

*Getestet, inklusive Selbst-Beförderung.*

Mit Schreibrecht auf einem Knoten lässt sich ein dbtable-Block anlegen und das Widget auf jede Tabelle stellen, auch `usr` oder `sess` ([plugin.ts](../../module/cms.cont.dbtable/plugin.ts#L245)). Die Liste zeigt danach `usr.pw`, und das Update ([plugin.ts](../../module/cms.cont.dbtable/plugin.ts#L181)) setzt die eigene Spalte `superuser` auf 1. Dazu kommt rohes SQL aus den Node-Settings in `where` ([query.ts](../../module/cms.cont.dbtable/lib/query.ts#L152)) und `ref_where` ([types.ts](../../module/cms.cont.dbtable/lib/types.ts#L104)); der Code nennt es „trusted", schreiben darf es aber jeder Editor per `PUT /api/cms/node/:node/settings/where`.

Vorher zu entscheiden: Ist Schreibrecht gegenüber Superuser eine Sicherheitsgrenze? A2, A3 und der `CODE_ACCESS`-Kommentar behandeln es so. Falls nein, entfallen N1–N3 und A2, und das gehört als Entscheidung oben ins Dokument.

Vorschlag: Tabellenwahl und SQL-Settings nur für Superuser; alternativ schliesst der Deny-Default aus N2 das Anlegen, dann bleibt aber das rohe SQL für Editoren bestehender Blöcke offen.

### N2. Editor legt sich jedes Backend-Panel als eigenen Inhalt an

*Anlegen getestet, die SQL-Ausführung darin nicht.*

`requireModuleAdmin` lässt jedes verlinkte Modul zu; sein Kommentar sagt „editorial, not security", und ohne `cms.accessRules` ist alles einfügbar ([api.ts](../../module/cms/api.ts#L22)). Ein Editor kann so `cms.backend.superuser.db.query` unter seine Seite hängen. Die Konsole prüft nur CSRF ([render.ts](../../module/cms.backend.superuser.db.query/render.ts#L40)), was zu „Zugriff = Nutzung" passt, aber den Zugriff hat er sich selbst gegeben. `starter.cms` gibt Editoren Schreibrecht ab Root ([plugin.ts](../../module/starter.cms/plugin.ts#L28)) und enthält `cms.accessRules` nicht; `cms.backend.users` und `cms.backend.superuser.module` sind dort verlinkt.

Ebenso fehlt der Deny-Default für den Zugriff auf bestehende mächtige Backend-Panel-Knoten (SQL-Konsole [db.query/render.ts](../../module/cms.backend.superuser.db.query/render.ts#L17), [db.cleanup/nodeApi.ts](../../module/cms.backend.superuser.db.cleanup/nodeApi.ts#L14), State-Dump, Request-Log, FileEditor): frisch installiert hängen sie nur an den Node-Rechten statt an `module.cms_access = 0`.

Vorschlag: Das Gate fürs Anlegen und Zuweisen wird zur Sicherheitsprüfung, und mächtige Module deklarieren `cms.default_access = 0` im Manifest (wird beim Install in `module.cms_access` vorbelegt — neues Vokabular, also vorher entscheiden). Kein Superuser-Check in den Panels selbst.

### N3. Schreibrecht führt zu JavaScript im App-Origin

*Getestet.*

Code in `cms.cont.html` braucht ADMIN, „editors (WRITE) maintain the content" ([api.ts](../../module/cms.cont.html/api.ts#L12)). Wer aber mit WRITE einen Block oder eine Seite anlegt, bekommt darauf automatisch Stufe 3 ([api.ts](../../module/cms/api.ts#L379), [api.ts](../../module/cms/api.ts#L306)) und schreibt danach `codefiles/js`. Das Skript läuft bei jedem Besucher, auch bei Superusern. Gleiches gilt für die Layouts mit Codefiles.

Vorschlag: Der Ersteller bekommt höchstens sein Recht auf dem Elternknoten statt fest 3, oder Code-Module fallen unter das Gate aus N2. Prüfen, was am Ersteller-Recht sonst hängt (`copy` vergibt ebenfalls 3).

### N4. Jeder eingeloggte User verändert fremde KI-Agenten

*API-Aufrufe getestet, ein Modelllauf nicht.*

„Anyone signed in may talk with any agent, and change it" ([api.ts](../../module/ai.agent/api.ts#L10)): Rolle und Tools ändern ([api.ts](../../module/ai.agent/api.ts#L51)) und Erinnerungen anlegen ([api.ts](../../module/ai.agent/api.ts#L77)), Letzteres ohne Prüfung auch bei von Modulen deklarierten Agenten. Beides landet im Systemprompt ([context.ts](../../module/ai.agent/lib/context.ts#L79)). Der Agent handelt mit den Rechten dessen, der die Session führt; pflanzt ein normaler User Anweisungen ein und spricht danach ein Superuser mit dem Agenten, laufen sie mit Superuser-Rechten. Das ist gespeicherte Prompt Injection über eine Rechtegrenze.

Vorschlag: Agenten und ihre Erinnerungen bekommen einen Besitzer, ändern dürfen nur er und Superuser; Erinnerungen aus Sessions getrennt behandeln, weil auch ein Gespräch sie füllen kann.

### N5. Agenten-Suche zeigt Nachrichten fremder Sessions

*Aus dem Code; im Test fehlte die Embedding-Collection.*

Sessions gehören dem, der sie begonnen hat, „nobody else sees it" ([api.ts](../../module/ai.agent/api.ts#L10)). `POST /api/ai.agent/agent/:agent/search` liefert aber jedem eingeloggten User Text aus allen Sessions des Agenten ([api.ts](../../module/ai.agent/api.ts#L61), [search.ts](../../module/ai.agent/lib/search.ts#L18)), samt Tool-Ergebnissen, falls diese mit indexiert werden (prüfen).

Vorschlag: Über die API nur die Sessions des Fragenden durchsuchen. Ob der Agent selbst weiter alles findet, ist getrennt zu entscheiden, sonst erfragt man es über ihn.

### N6. Neue dbtable-Felder sind standardmässig editierbar, auch für Besucher

*Aus dem Code; ein bestehender Test zeigt das Update ohne Login ([dbtable.test.ts](../../module/cms.cont.dbtable/tests/dbtable.test.ts#L72)).*

„Who may see the list may use it" ([plugin.ts](../../module/cms.cont.dbtable/plugin.ts#L167)), und das Widget legt eigene Spalten mit `edit: true` an ([plugin.ts](../../module/cms.cont.dbtable/plugin.ts#L284)). Auf einer öffentlichen Seite kann damit nach dem Hinzufügen eines Felds jeder Besucher jede erreichbare Zeile ändern.

Vorschlag: `edit` per Default aus; die Regel selbst bleibt.

### N7. dbtable-Typ `html` gibt ungefiltert aus

*Aus dem Code.*

`read` und `edit` setzen den Wert roh ein ([types.ts](../../module/cms.cont.dbtable/lib/types.ts#L48)), am Sanitizer vorbei, den CMS-Texte bei der Ausgabe durchlaufen. Wer das Feld bearbeiten darf, wegen N6 womöglich jeder Besucher, setzt Skript für alle anderen Betrachter.

Vorschlag: `sanitizeHtml(..., policyOf(app))` wie bei Texten.

### N8. Node-Settings sind für jeden Leser offen

*Getestet: anonymes Lesen eines gesetzten `where`.*

`GET /api/cms/node/:node/settings` läuft unter `nodeRead` ([api.ts](../../module/cms/api.ts#L614)), auch `shape` liefert sie. Sichtbar werden etwa die Empfänger-Adressen von Formularen ([plugin.ts](../../module/cms.cont.form/plugin.ts#L16)) und das SQL von dbtable. Ein Modul mit Secret in den Node-Settings fand sich nicht (Suche nach Feldnamen), die Route wäre dafür aber offen.

Vorschlag: Lesen der Settings und `shape` mit `nodeWrite`; vorher prüfen, ob Frontend-Code sie als Leser braucht.

### N9. Web-Push nimmt anonym jeden Endpoint und jeden Kanal an

*Aus dem Code.*

`POST` auf die Subscription ist `Access.PUBLIC` und speichert `endpoint` ungeprüft ([plugin.ts](../../module/messaging.webpush/plugin.ts#L55)); der Versand ruft ihn über `web-push-neo` auf, nicht über `safeFetch` ([mod.ts](../../module/messaging.webpush/mod.ts#L81)). Das ist Blind-SSRF per POST, sobald an den Empfänger gesendet wird. Kanäle sind ohne Prüfung abonnierbar ([plugin.ts](../../module/messaging.webpush/plugin.ts#L62)), Inhalte eines nicht für Besucher gedachten Kanals gehen also an jeden. Issue 256 nennt diesen Aufrufer nicht.

Vorschlag: nur `https:` und öffentliche Ziele annehmen und beim Senden wieder prüfen; ob `web-push-neo` einen eigenen Fetch zulässt, klären. Kanäle mit Sichtbarkeit versehen, falls es interne gibt.

### N10. SMS- und Mail-Verifizierung ist nur pro Adresse begrenzt

*Aus dem Code.*

`requestCode` wartet 60 Sekunden pro Adresse ([verify.ts](../../module/messaging/lib/verify.ts#L33)), aber nicht pro User. Mit `addPhone` ([mod.ts](../../module/messaging.sms/mod.ts#L56)) kann ein Konto beliebig viele Nummern anschreiben: SMS-Pumping auf Kosten der Site. Gleiches Muster bei der Mail-Verifizierung (Aufrufer dort nicht einzeln gelesen).

Vorschlag: Obergrenze pro User und Stunde in `requestCode`, gerechnet aus den offenen Claims, ohne neue Tabelle.

### N11. Guthaben lässt sich auf MySQL und Postgres doppelt ausgeben

*Aus dem Code.*

`add` prüft den Saldo per `SELECT SUM` und fügt danach ein, in einer Transaktion, aber ohne Sperre ([mod.ts](../../fin/fin.payment.credit/mod.ts#L23)). Bei Verbindungspool sehen zwei parallele Zahlungen denselben Saldo. SQLite ist vermutlich nicht betroffen (eine Verbindung), nicht geprüft.

Vorschlag: bedingtes Insert (`INSERT … SELECT … WHERE SUM + amount >= 0`) oder eine Sperre pro User und Währung.

### N12. Offener Redirect über `return` beim Bezahlen

*Aus dem Code.*

`return` wird ungeprüft gespeichert ([api.ts](../../fin/fin.invoice/api.ts#L182), [mod.ts](../../fin/fin.payment/mod.ts#L113)) und `payment/return/<token>` leitet dorthin weiter ([plugin.ts](../../fin/fin.payment/plugin.ts#L75)). Wer eine Rechnung hat, baut so einen Link auf die Site, der nach aussen führt. `auth.oauth` und `ai.chatgpt` begrenzen ihre Rückkehrziele bereits.

Vorschlag: im API-Verb nur Ziele derselben App zulassen; `create()` bleibt für Module frei. `cms.shop` macht das seit 2026-11-10 schon so ([api.ts](../../shop/cms.shop/api.ts#L67)), offen ist noch `fin.invoice`.

### N13. `set_grp` im Benutzer-Panel umgeht `canManageMembers`

*Aus dem Code.*

Das Gruppen-Panel lässt Mitglieder nur von Superusern und Gruppenmitgliedern verwalten ([nodeApi.ts](../../module/cms.backend.groups/nodeApi.ts#L7)); `set_grp` im Benutzer-Panel prüft das nicht ([nodeApi.ts](../../module/cms.backend.users/nodeApi.ts#L83)) und nimmt auch sich selbst in jede Gruppe auf. Praktisch gering, weil dasselbe Panel die Passwörter von Nicht-Superusern setzt. Aber die Regel gilt nur an einer von zwei Stellen.

Vorschlag: dieselbe Prüfung, oder die Regel als überflüssig streichen.

### N14. Bestellbestätigung geht ungeprüft und unbegrenzt an `bill_email`

*Aus dem Code.*

`shp3` ist gelöscht, das Muster steckt jetzt in `cms.shop`: die Adresse setzt der Besucher (`PUT cart/party`, [api.ts](../../shop/cms.shop/api.ts#L194)), die Bestätigung geht bei jeder Bestellung dorthin ([plugin.ts](../../shop/cms.shop.mail/plugin.ts#L49)), mit von ihm gewählten Adressfeldern im Text (escaped). Die Site verschickt so Mails an fremde Adressen. Dasselbe Muster wie #282 unten.

Vorschlag: Limit pro Client oder IP über das `suspicious`-Signal; bei Bedarf Spam-Check wie beim Formular.

### N15. SEO-Cache pro gefälschtem Host

*Aus dem Code.*

`robots.txt` und `sitemap.xml` cachen pro `origin` ohne Eviction ([plugin.ts](../../module/seo/plugin.ts#L36)). Solange `core.hosts` leer ist, wird jeder Host angenommen ([plugin.ts](../../module/core/plugin.ts#L180)); jeder neue baut die ganze Sitemap und bleibt im Speicher.

Vorschlag: Cache unabhängig vom Host halten und die Basis beim Ausliefern einsetzen, oder die Einträge begrenzen.

### M1. KI-, Web- und Browser-API ohne Budget pro User

*Aus dem Code.*

`ai.api` gibt jedem eingeloggten User Text, Bilder, Musik und Sprache mit frei gewähltem Modell ([api.ts](../../module/ai.api/api.ts#L7)), `ai.web` sucht und crawlt bis 100 Seiten pro Aufruf ([plugin.ts](../../module/ai.web/plugin.ts#L53)). Mit `auto_create` bei einem OAuth-Provider ([plugin.ts](../../module/auth.oauth/plugin.ts#L170)) ist „eingeloggt" jeder mit einem Konto dort. Die Kosten der Site sind dann nach oben offen. `browser` ist seit 2026-11-10 auf 5 offene Seiten pro User begrenzt ([api.ts](../../module/browser/api.ts#L11)).

Zu entscheiden: bleibt „eingeloggt = darf Kosten verursachen" die Regel? Falls nein, ein Budget pro User (aus `ai.stats` gerechnet) oder ein Recht auf die Kosten-Verben.

### M2. IoT-Blöcke umgehen die Superuser-Regel der IoT-API

*Aus dem Code.*

Die IoT-API ist „superuser-only" ([api.ts](../../iot/iot/api.ts#L11)). Ein Editor legt aber `cms.cont.iot.values` mit `provider: 0` an und sieht alle Entitäten aller Provider ([plugin.ts](../../iot/cms.cont.iot.values/plugin.ts#L10)); über `cms.cont.iot.command` führt er jedes gespeicherte Kommando aus ([plugin.ts](../../iot/cms.cont.iot.command/plugin.ts#L36)). Ein weiterer Fall von N1/N2, hängt an derselben Entscheidung.

Vorschlag: mit N2 lösen (mächtige Module per Default nicht einfügbar), sonst Provider- und Kommando-Wahl in den Node-Settings nur für Superuser.

### M3. WebAuthn nimmt jede Subdomain von `rpId` als Origin

*Aus dem Code.*

`expectedOrigins` nimmt den Origin des Requests, wenn sein Host `rpId` ist oder darunter liegt ([plugin.ts](../../module/auth.webauthn/plugin.ts#L52)). Wer eine Subdomain kontrolliert, lässt dort eine Passkey-Bestätigung erzeugen und reicht sie mit gefälschtem `Host` an die App weiter; das geht, solange `core.hosts` leer ist (siehe N15). Die Subdomain-Regel ist laut Test gewollt („passes under rpId").

Vorschlag: nur `rpId` selbst, den Host von `core.url` und `core.hosts` zulassen. Sites mit mehreren Subdomains müssten diese dann in `core.hosts` führen, was der Host-Guard ohnehin will.

### M4. Zustimmung zu den AGB nur im Browser geprüft

*Aus dem Code.*

`cms.cont.shop.accept` ist eine `required`-Checkbox im Formular ([plugin.ts](../../shop/cms.cont.shop.accept/plugin.ts#L8)); `POST cart/order` erfährt nichts davon. Eine Bestellung über die API kommt ohne Zustimmung durch, und die Bestellung hält nicht fest, dass zugestimmt wurde.

Vorschlag: die Checkbox schreibt per `cart/data` (`{ accepted: … }`) in die Bestellung, das Modul prüft es in `shop:order-check`. Braucht Client-Code in `cms.cont.shop.buy`, deshalb nicht nebenbei gemacht.

### M5. 404-Tracking schreibt ohne Limit

*Aus dem Code.*

Jede 404-Antwort schreibt eine Zeile in `m_error_report` ([plugin.ts](../../module/error_report/plugin.ts#L170)), anders als die Browser-Reports ohne Intake-Limit. Ein Scanner füllt die Tabelle beliebig. Seit 2026-11-10 wartet die Antwort wenigstens nicht mehr auf die Zeile; das Intake-Limit zählt jetzt pro IP und App statt pro Client (der ohne Cookie jedes Mal neu war).

Vorschlag: dasselbe Limit pro IP, aber mit eigenem Zähler, damit eine Seite mit vielen fehlenden Bildern die JS-Reports nicht verdrängt.

### K1. App-Schlüssel `core._secret` liegt in der DB

*Aus dem Code, 2026-12-07 (Krypto-Durchgang; Session-Tokens und `cid` werden seither nur noch als Digest gespeichert).*

Der Schlüssel für alle dauerhaften HMAC-Signaturen wird beim ersten Start erzeugt und in den Settings gespeichert ([plugin.ts](../../module/core/plugin.ts#L150)). Wer die DB oder ein Backup hat, fälscht damit Datei-Freigaben, Abmeldelinks, Kurz-URLs und Tracking-Links. Nach der Token-Umstellung ist das die grösste Lücke, die ein DB-Leck noch öffnet.

Vorschlag: den Schlüssel aus der Umgebung oder einer Datei ausserhalb der DB beziehen, die DB nur als Rückfall, wenn nichts gesetzt ist; bestehende Sites laufen so unverändert weiter. Neue Konvention, braucht eine Entscheidung.

### G6b. `wp.redirects`: `is_regex` ohne ReDoS-Schutz
- [wp.redirects/plugin.ts](../../wp/wp.redirects/plugin.ts#L23): `is_regex` kompiliert beliebige Regexes (von Superusern angelegt) ohne Laufzeit-/Komplexitätsgrenze gegen katastrophales Backtracking.

### G6d. `cms.cont.wp.register`: Unverifizierte E-Mail direkt in `usr_contact` & case-sensitiver Username-Check
- [cms.cont.wp.register/plugin.ts](../../wp/cms.cont.wp.register/plugin.ts#L37-L54): Schreibt die ungeprüfte Registrierungs-E-Mail direkt in `usr_contact` (Vertrag in [contacts.ts](../../module/core/lib/contacts.ts#L8): dort stehen nur verifizierte Adressen) und prüft `usr.username` case-sensitiv statt per `LOWER(TRIM(username))` wie in [login.ts](../../module/core/lib/auth/login.ts#L51).

### G6e. `wp.backend_ux`: Quick-Jump-Suche zeigt Seiten ohne Rechteprüfung
- [wp.backend_ux/plugin.ts](../../wp/wp.backend_ux/plugin.ts#L138-L150): `api.search.get` verlangt nur `backendUser` (`access > 0` auf `cms.backend`), durchsucht danach aber alle CMS-Seiten unter Root ohne `child.access()`/`isReadable()` zu prüfen.

### G6f. `cms.backend.system.wp_backup`: Hardcodierte `SKIP_TABLES`-Denylist übersieht Geheimnisse anderer Module
- [cms.backend.system.wp_backup/plugin.ts](../../wp/cms.backend.system.wp_backup/plugin.ts#L12-L15): Schliesst Core-Auth-Tabellen aus, exportiert aber u. a. `wp_webhook` (`secret`), `wp_page_password` (`password_hash`), `wp_preview_token`, `oauth_provider` (`client_secret`) und `ai_provider` (API-Keys).

### G6g. `cms.backend.cms.wp_posts`: Quick Draft schreibt `vars.body` unescaped in `<p>`
- [cms.backend.cms.wp_posts/plugin.ts](../../wp/cms.backend.cms.wp_posts/plugin.ts#L55): `textBlock.text("main", ctx.lang, \`<p>${body}</p>\`)` escaped den Textarea-Inhalt nicht per `hee(body)`.

### G6h. `fin.payment.stripe`: Webhook prüft `t`-Timestamp nicht auf Vorhandensein / Replay-Fenster
- [fin.payment.stripe/lib/provider.ts](../../fin/fin.payment.stripe/lib/provider.ts#L112-L114): Fehlt `t` im `stripe-signature`-Header, wird dennoch HMAC über `"undefined." + body` berechnet statt sofort `[]` zurückzugeben; zudem wird das Alter von `t` nicht gegen Replay geprüft.

### G6i. `wp.seo`: `html-ready` injiziert `headHtml`/`customCss`/`customJs` auch auf Nicht-CMS-Seiten
- [wp.seo/plugin.ts](../../wp/wp.seo/plugin.ts#L117-L129): Prüft nur `c.mainNode?.vs.module === "cms.layout.backend"`, nicht ob `c.mainNode` überhaupt existiert — dadurch werden Custom-HTML/-CSS/-JS auch auf `/authorize` (OAuth-Login/Consent), 401-Passwort- und 503-Wartungsseiten injiziert.

### G6j. `wp.backend_ux`: Quick-Jump-Suche listet alle `usr.username` (inkl. Superuser) ohne Rechteprüfung
- [wp.backend_ux/plugin.ts](../../wp/wp.backend_ux/plugin.ts#L152-L158): Ergänzend zu G6e fragt `api.search.get` direkt `SELECT id, username FROM usr` ab und liefert allen `backendUser`-Benutzern sämtliche Usernames (auch Superuser), ohne Zugriff auf `cms.backend.users` oder `superuser`-Filter zu prüfen (anders als [cms.frontend.search/search.ts](../../module/cms.frontend.search/search.ts#L126-L132)).

### G6k. `auth.oauth`: `jwtPayload()` ohne `try/catch` & `exp` nicht verpflichtend
- [auth.oauth/lib/provider.ts](../../module/auth.oauth/lib/provider.ts#L11-L13), [L119-L125](../../module/auth.oauth/lib/provider.ts#L119-L125): `jwtPayload(tok.id_token)` wirft bei fehlerhaftem Base64/JSON einen ungefangenen Fehler (HTTP 500 statt 400/502); zudem prüft `(claims.exp && claims.exp < unixTime())` nur bei truthy `exp` und akzeptiert Tokens ohne bzw. mit `exp: 0`.

### G6l. `auth.webauthn/pub/stepup.js` & `core/pub/js/stepUpDialog.js`: Übersetzung unescaped in `innerHTML`
- [auth.webauthn/pub/stepup.js](../../module/auth.webauthn/pub/stepup.js#L8): `root.innerHTML = \`<button type=button>${await t\`Use passkey\`}</button><output></output>\`` setzt den übersetzten String ohne `hee()` bzw. `html.async` in `innerHTML` ein.
- [stepUpDialog.js](../../module/core/pub/js/stepUpDialog.js#L71-L74): `proveForm()` setzt `${await t\`Confirm\`}` ebenfalls ohne `hee()` in `root.innerHTML` ein.

### G6m. `calendar/ics.ts`: Keine CR/LF-Bereinigung in `ORGANIZER`, `UID`, `URL`, `IMAGE`
- [calendar/ics.ts](../../module/calendar/ics.ts#L27), [L33-L40](../../module/calendar/ics.ts#L33-L40): `organizer.name` entfernt nur `"`, aber weder `organizer.name`/`organizer.email` noch `entry.id`/`entry.url`/`entry.image`/`entry.status` entfernen `\r`/`\n` — Zeilenumbrüche können beliebige ICS-Properties injizieren.

### G6n. `cms.cont.wp.blog`: Feed-Endpunkt (`?wp_feed=json|rss`) prüft `node.isReadable()` nicht
- [cms.cont.wp.blog/plugin.ts](../../wp/cms.cont.wp.blog/plugin.ts#L152-L157): Prüft nur `node.exists() && node.vs.module === "cms.cont.wp.blog"`, nicht `await node.isReadable()` — der Titel privater/offline Blog-Seiten sowie öffentlich gesetzte Kindseiten sind über den Feed-Endpunkt abrufbar.

### G6o. `wp`-Backend-Panels ändern beliebige Zielseiten ohne `target.access()`-Prüfung
- [cms.backend.cms.wp_posts/plugin.ts](../../wp/cms.backend.cms.wp_posts/plugin.ts#L39-L168), [cms.backend.cms.wp_seo_audit/plugin.ts](../../wp/cms.backend.cms.wp_seo_audit/plugin.ts#L38-L49), [cms.backend.cms.wp_translations/plugin.ts](../../wp/cms.backend.cms.wp_translations/plugin.ts#L29-L37): Mutieren beliebige übergebene `page_id`s (Titel, SEO-Texte, `searchable`, `access`, Passwort, Preview-Token) ohne pro Ziel-Node `await target.access() >= 2` zu prüfen (anders als [cms.backend.cms.module/plugin.ts](../../module/cms.backend.cms.module/plugin.ts#L126)).

### G6p. `cms.backend.cms.wp_redirects`: `add_rule` validiert URL-Schema von `target` nicht
- [cms.backend.cms.wp_redirects/plugin.ts](../../wp/cms.backend.cms.wp_redirects/plugin.ts#L24-L35): Anders als `promote_id` direkt darunter ([L41](../../wp/cms.backend.cms.wp_redirects/plugin.ts#L41)) prüft `add_rule` das Ziel-Schema nicht und akzeptiert auch `javascript:`/`data:`-Ziele.

### G6q. `wp.consent`: `api.record.post` schreibt unbegrenzt anonym in `wp_consent_log`
- [wp.consent/plugin.ts](../../wp/wp.consent/plugin.ts#L47-L66): Öffentlicher POST-Endpunkt (`Access.PUBLIC`) ohne Rate-Limit oder Zeilen-Cap; bei aktivem `logConsent` kann jeder anonyme Client die Tabelle mit 2-KB-Zeilen fluten (analog zu M5).

### G6r. `wp.customizer`: `html-ready` injiziert auf Nicht-CMS-Seiten & `PRESETS[presetKey]` ohne `Object.hasOwn`
- [wp.customizer/plugin.ts](../../wp/wp.customizer/plugin.ts#L30), [L36](../../wp/wp.customizer/plugin.ts#L36): Prüft wie `wp.seo` (G6i) nur `mainNode?.vs.module === "cms.layout.backend"`, nicht ob `mainNode` existiert; zudem erfolgt `PRESETS[presetKey]` ohne `Object.hasOwn()`.

### G6s. `fin.invoice`: `internal_note` wird über die Kunden-API (`Access.USER`) offengelegt
- [fin.invoice/api.ts](../../fin/fin.invoice/api.ts#L40-L43): `shown()` entfernt nur `data` für Nicht-Superuser, liefert aber alle übrigen Spalten von `invoice` — einschliesslich `internal_note` („ours alone, never printed") — an angemeldete Kunden (`GET /api/fin.invoice/invoices`, `GET /api/fin.invoice/invoice/:id`).

### G6t. `oauth_server`: Newline-Injection in `validRedirectUri()` umgeht HTTPS-/Loopback-Prüfung
- [oauth_server/mod.ts](../../module/oauth_server/mod.ts#L173-L180): `URL.parse(uri)` strippt `\r`/`\n`/`\t`, `validRedirectUri()` gibt aber den unveränderten String zurück; da `oauth_client.redirect_uris` mit `"\n"` gejoint und in `authorize()` wieder an `"\n"` gesplittet wird, lassen sich über `\n` beliebige `http:`/`javascript:`-Redirect-URIs registrieren.

### G6u. `ops/cms.backend.hosting.backup`: INI- & `.env`-Newline-Injection im Root-Backup-Helper
- [cms.backend.hosting.backup/host/helper.ts](../../ops/cms.backend.hosting.backup/host/helper.ts#L94-L99), [L120-L131](../../ops/cms.backend.hosting.backup/host/helper.ts#L120-L131), [L642-L666](../../ops/cms.backend.hosting.backup/host/helper.ts#L642-L666): `buildRcloneRemote()` interpoliert `host`/`user`/`driveId`/`driveType` ohne `\r`/`\n`-Prüfung in `rclone.conf`, und `formatEnv()` lässt `\n` in `backup.env` zu (obwohl `parseEnv()` an `\n` trennt).

### G6v. `wp.redirects`: Open Redirect durch Capture-Substitution (`$1..$n`)
- [wp.redirects/plugin.ts](../../wp/wp.redirects/plugin.ts#L93-L97): `/^https?:\/\//i` wird erst nach dem Einsetzen von `$1..$n` aus dem Request-Pfad geprüft (z. B. `old/* → $1` erlaubt `/old/https://evil.com`); zudem expandiert sequenzielles `replaceAll` Platzhalter innerhalb bereits eingesetzter Captures.

### G6w. `wp.taxonomy`: Öffentliche Related-API gibt private/Entwurfs-Seiten-IDs preis
- [wp.taxonomy/plugin.ts](../../wp/wp.taxonomy/plugin.ts#L78-L85): `api.page.:pageId.related.get` (`Access.PUBLIC`) gibt `relatedPageIds()` ohne `node.isReadable()`-Filter zurück (anders als [cms.cont.wp.taxonomy/plugin.ts](../../wp/cms.cont.wp.taxonomy/plugin.ts#L80)).

### G6x. `wp.workflow`: `pending_review`-Seiten für eingeloggte Nicht-Editoren lesbar
- [wp.workflow/plugin.ts](../../wp/wp.workflow/plugin.ts#L62-L65): `node:access` prüft `e.access === 1 && !e.user` — anonyme Besucher werden gesperrt, aber eingeloggte Benutzer mit Leserecht (`access === 1`) sehen `pending_review`-Seiten.

### G6y. `cms.filebrowser`: `api.search.get` leakt Titel/IDs privater Seiten bei geteilten Dateien
- [cms.filebrowser/plugin.ts](../../module/cms.filebrowser/plugin.ts#L93-L96): Hängt zu jeder lesbaren Datei alle `page_file`-Seiten (`page.id`, `page.title()`) an, ohne `page.isReadable()`/`page.access()` zu prüfen.

### G6z. `cms.cont.search`: Breadcrumb rendert Vorfahren-Seiten ohne `isReadable()`-Prüfung
- [cms.cont.search/plugin.ts](../../module/cms.cont.search/plugin.ts#L130-L133): Rendert Links und Titel aller Pfad-Vorfahren ohne `p.isReadable()` (anders als [cms.frontend.search/search.ts](../../module/cms.frontend.search/search.ts#L35)).

### G7a. `cms.frontend`: `api.feedback` offen für jeden `Access.USER` ohne Edit-Recht & Rate-Limit
- [cms.frontend/plugin.ts](../../module/cms.frontend/plugin.ts#L137-L179): Jeder eingeloggte Benutzer kann `cms.feedback.email` auslesen (`GET`) und unbegrenzt E-Mails an diese Adresse auslösen (`POST`).

### G7b. `fin.invoice`: Entwurfs-Dateien über `dbFile:access-fallback` abrufbar
- [fin.invoice/plugin.ts](../../fin/fin.invoice/plugin.ts#L48): `SELECT 1 FROM invoice WHERE file_id = ${e.file.id} AND usr_id = ${usrId}` filtert `status <> 'draft'` nicht aus (anders als [fin.invoice/api.ts](../../fin/fin.invoice/api.ts#L107)).

### G7c. `cms.backend.fin.invoice`: Unescaped `e.message` in un-sandboxed `<iframe srcdoc>`
- [cms.backend.fin.invoice/render.ts](../../fin/cms.backend.fin.invoice/render.ts#L256), [L332](../../fin/cms.backend.fin.invoice/render.ts#L332), [L394](../../fin/cms.backend.fin.invoice/render.ts#L394), [L537](../../fin/cms.backend.fin.invoice/render.ts#L537): `document(app, id).catch((e) => \`<p>${e.message}</p>\`)` schreibt `e.message` ohne `hee()` in `srcdoc`.

### G7d. `cms.backend.superuser.shorturl` & `cms.backend.newsletter`: `<a href>` ohne URL-Schema-Prüfung
- [cms.backend.superuser.shorturl/plugin.ts](../../module/cms.backend.superuser.shorturl/plugin.ts#L66) & [cms.backend.newsletter/render.ts](../../module/cms.backend.newsletter/render.ts#L410): Rendern `shorturl.url` direkt in `<a href="${url}">` ohne `http(s):`-Prüfung (wie `backend.link()`).

### G7e. `cms.cont.wp.darkmode` & `wp.consent`: `html-ready` injiziert auf Nicht-CMS-Seiten (Ergänzung zu G6i/G6r)
- [cms.cont.wp.darkmode/plugin.ts](../../wp/cms.cont.wp.darkmode/plugin.ts#L14) & [wp.consent/plugin.ts](../../wp/wp.consent/plugin.ts#L23): Prüfen nicht, ob `c.mainNode` existiert (injizieren Skript/Banner auf `/authorize` u. a.).

### G7f. `auth.backup_codes`, `auth.otp`, `auth.totp`: Unescaped `t` in `stepup.js` (Ergänzung zu G6l)
- [auth.backup_codes/pub/stepup.js](../../module/auth.backup_codes/pub/stepup.js#L9), [auth.otp/pub/stepup.js](../../module/auth.otp/pub/stepup.js#L10-L11), [auth.totp/pub/stepup.js](../../module/auth.totp/pub/stepup.js#L9): Setzen übersetzte Strings ohne `hee()` in HTML-Strings für `proveForm()` (`innerHTML`).

### G7g. `cms.versions`: `publish-node` erlaubt beliebigen Editoren unbegrenzte permanente SQL-Views
- [cms.versions/plugin.ts](../../module/cms.versions/plugin.ts#L78-L88), [serverInterface.ts](../../module/cms.versions/serverInterface.ts#L10-L23), [Vers.ts](../../module/cms.versions/lib/Vers.ts#L97-L119): `POST /api/cms.versions/publish-node` (`Access.USER`) übergibt beliebige `toSpace`/`fromSpace`/`fromLog`-Werte an `ensureView()`. Jeder Benutzer mit Edit-Recht auf einer einzelnen Seite kann beliebig viele permanente `_vers_0_space_<N>_<table>`-Views in der DB anlegen und `dbState(db).views` im RAM unbegrenzt wachsen lassen.

### G7h. Browser-XSS über unescaped `innerHTML` in Panel-Tree, SQL-Autocomplete & Übersetzungen
- [cms.frontend/pub/panel/tree.js](../../module/cms.frontend/pub/panel/tree.js#L61), [L158](../../module/cms.frontend/pub/panel/tree.js#L158): `editNode()` schreibt rohes `input.value` in `node.data.title`, und `renderNode()` setzt `${d.title}` unescaped in `a.innerHTML`.
- [cms.backend.superuser.db.query/pub/main.js](../../module/cms.backend.superuser.db.query/pub/main.js#L64): Setzt DB-Tabellen-/Spaltennamen unescaped in `box.innerHTML`.
- [cms.frontend/pub/panel/widgets/more.js](../../module/cms.frontend/pub/panel/widgets/more.js#L97-L98) sowie die `list.innerHTML = labels.empty`-Zuweisungen in 9 `my.*`-Modulen ([cms.cont.my.webauthn](../../module/cms.cont.my.webauthn/pub/main.js#L32-L41), `totp`, `api_keys`, `phones`, `oauth`, `emails`, `fin.my.domains`, `fin.my.invoices`, `fin.my.subscriptions`): setzen übersetzte Strings unescaped als HTML ein.

---

## Weitere Security-Issues (aus Code-Reviews)

| Issue | Wichtigkeit | Aufwand | Punkte | Zeilen Code |
| --- | ---: | ---: | ---: | ---: |
| 256. Manche Outbound-Aufrufe umgehen `safeFetch` | **** | *** | 12 | +90 |
| 263. Datei-Transformationen haben keine harten Limits | **** | *** | 12 | +110 |
| 332. Coupon: Double-Spend + Lost-Update auf `shop_coupon.value` | *** | ** | 12 | +15 |
| 339. Prototype-Key-Lookups ohne `Object.hasOwn()` in Core, CMS & Modulen | *** | ** | 12 | +25 |
| 44. App-Pfad-Policy ist zu grob und nur lexikalisch | ***** | **** | 10 | +100 |
| 264. Multipart-Uploads landen vollständig im Speicher | **** | **** | 8 | +160 |

### 256. Manche Outbound-Aufrufe umgehen `safeFetch`

`safeFetch()` ist inzwischen solide: Verbindung auf die geprüfte IP gepinnt, Redirects neu geprüft, `100.64.0.0/10` und IPv6-Sonderbereiche abgedeckt ([fileStream.ts](../../module/core/lib/fileStream.ts#L93), [fileStream.ts](../../module/core/lib/fileStream.ts#L147)).

Offen: Aufrufer mit direktem `fetch` — AI, OAuth, Übersetzung und der Domain-Monitor, der Redirects einer eingegebenen Domain ohne `safeFetch` folgt ([check.ts](../../ops/cms.backend.domain_monitor/lib/check.ts#L264); Scan-Fund vom 2026-09-29). Feste Provider-URLs sind weniger kritisch als frei wählbare Ziele.

Vorschlag: Aufrufe mit nicht vertrauenswürdigen Zielen über `safeFetch`; Timeouts, Grössenlimits und erlaubte Ziele pro Dienst.

### 263. Datei-Transformationen haben keine harten Limits

Öffentliche `dbFile`-URLs akzeptieren beliebig grosse Werte für Dimension, Seite, Frame, Zoom, DPR und Qualität ([DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L281)). Jeder Wert erzeugt einen Cache-Eintrag und kann externe Prozesse starten.

Schon vorhanden: geteilte laufende Jobs, globale Parallelitätsgrenze ([limit.ts](../../module/core/lib/transform/limit.ts)), Pipeline-Timeout ([FileTransformer.ts](../../module/core/lib/transform/FileTransformer.ts#L181)), `DbFile.url()` auf `TransformOptions` + Grant begrenzt ([DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L214)).

Offen: Obergrenzen, Cache-Quota mit Eviction, Abbruch mit dem Request, kurzes Negativ-Caching bei Fehlern ([FileTransformer.ts](../../module/core/lib/transform/FileTransformer.ts#L118)).

### 332. Coupon: Double-Spend + Lost-Update auf `shop_coupon.value`

Der Deckel wird beim Berechnen aus `coupon.value` gelesen ([cms.shop.coupon/plugin.ts#L44](../../shop/cms.shop.coupon/plugin.ts#L44)), der Abzug erfolgt erst bei `shop:ordered` als Read-Modify-Write (`Math.max(0, value - spent)`, [L72-L75](../../shop/cms.shop.coupon/plugin.ts#L72-L75)). Zwei parallele `place()` bekommen beide den vollen Rabatt. Vorschlag: atomarer Abzug im `UPDATE` + Deckelprüfung beim Einfügen (vgl. N11).

### 339. Prototype-Key-Lookups ohne `Object.hasOwn()` in Core, CMS & Modulen

[core/lib/contacts.ts#L45](../../module/core/lib/contacts.ts#L45) (`TYPES[type]`), [core/lib/api/invoke.ts#L21-L22](../../module/core/lib/api/invoke.ts#L21-L22), [uncdn/plugin.ts#L110](../../module/uncdn/plugin.ts#L110) (`MEDIA_TYPES[...]`), [cms.cont.jassen/decks.ts#L76](../../extras/cms.cont.jassen/decks.ts#L76) (`v in DECKS`), [cms.cont.redirect/plugin.ts#L29](../../module/cms.cont.redirect/plugin.ts#L29), [cms.backend.cms.history/plugin.ts#L67](../../module/cms.backend.cms.history/plugin.ts#L67), [fileEditor/view/codemirror.ts#L74-L80](../../module/fileEditor/view/codemirror.ts#L74-L80), [translate.export/plugin.ts#L23-L27](../../module/cms.backend.config.translate.export/plugin.ts#L23-L27), [cms.backend.ai.web/plugin.ts#L129](../../module/cms.backend.ai.web/plugin.ts#L129), [ticket/mod.ts#L20](../../module/ticket/mod.ts#L20), [wp.customizer/plugin.ts#L36](../../wp/wp.customizer/plugin.ts#L36) (`PRESETS[presetKey]`), [cms.backend.config.wp_customizer/plugin.ts#L34](../../wp/cms.backend.config.wp_customizer/plugin.ts#L34), [cms.cont.wp.callout/plugin.ts#L21](../../wp/cms.cont.wp.callout/plugin.ts#L21), [cms.cont.wp.share/plugin.ts#L46](../../wp/cms.cont.wp.share/plugin.ts#L46).

### 44. App-Pfad-Policy ist zu grob und nur lexikalisch

`assertAllowedPath()` erlaubt App-Root und alle Modulverzeichnisse ([App.ts](../../module/core/lib/App.ts#L233-L241)), und `fileEditor.save` nutzt dieselbe Policy zum Schreiben ([fileEditor/plugin.ts](../../module/fileEditor/plugin.ts#L7)). Lesen, Editieren und Installieren sind damit nicht getrennt.

Zudem prüfen `assertAllowedPath()` und `pubPath()` nur den Pfadstring, nicht den realen Pfad ([App.ts](../../module/core/lib/App.ts#L233-L241), [Ctx.ts](../../module/core/lib/ctx/Ctx.ts#L109)): Ein Symlink kann nach aussen zeigen. Der Root selbst wird wegen `root + sep` abgelehnt.

Vorschlag: drei Policies (`assertPublicPath`, `assertEditablePath`, `assertInstallPath`) mit `realPath()`-Roots. Bei neuen Dateien den realen Parent prüfen; ein offenes Handle verkleinert das TOCTOU-Fenster. Roots nach dem Modul-Init einmal berechnen und cachen (früher Issue 165).

### 264. Multipart-Uploads landen vollständig im Speicher

`ReqBody` begrenzt die Gesamtgrösse, ruft dann aber `formData()` auf — der ganze Body inklusive Dateien liegt im Speicher ([ReqBody.ts](../../module/core/lib/ctx/ReqBody.ts#L73)). Das spätere Spooling kopiert nur das gepufferte `File` auf Disk.

Vorschlag: Streaming-Multipart-Parser, der Dateien direkt in Tempfiles schreibt. Gesamtgrösse, Einzeldatei, Anzahl Dateien/Felder und Zeit getrennt begrenzen; Cleanup wie bisher pro Request.

### Weitere Einzel-Funde (XSS, Sanitizer, Zugriff, OOM)

- **Chunked `res.arrayBuffer()` ohne Streaming-Limit vor Grössenprüfung:** [ai.web/readers/fetch.ts#L28-L31](../../module/ai.web/readers/fetch.ts#L28-L31), [uncdn/plugin.ts#L66-L67](../../module/uncdn/plugin.ts#L66-L67).
- **Stored XSS:** [cms.cont.wp.reusable/plugin.ts#L46](../../wp/cms.cont.wp.reusable/plugin.ts#L46) (`title` unescaped).
- **Sanitizer / Style-Injection / Zugriffsprüfungen:** [cms/lib/sanitize.ts#L42](../../module/cms/lib/sanitize.ts#L42) (Protokoll-Regeln überschreiben sich), [cms.cont.image/plugin.ts#L35-L39](../../module/cms.cont.image/plugin.ts#L35-L39) (`cssLen`), [cms.cont.login.password/plugin.ts#L60-L61](../../module/cms.cont.login.password/plugin.ts#L60-L61) / [cms.cont.trash/plugin.ts#L14-L21](../../module/cms.cont.trash/plugin.ts#L14-L21) / [cms.cont.not_found/plugin.ts#L32-L36](../../module/cms.cont.not_found/plugin.ts#L32-L36) (`isReadable`/Denylist), [fin.hosting/mod.ts#L103-L133](../../fin/fin.hosting/mod.ts#L103-L133) (Alias-Owner-Wechsel umgeht Abo-Check).

---

## Security-Ideen & Härtung

### 19. `_`-Settings gibt keine API heraus, auch nicht dem Superuser

`GET /api/core/settings/core` liefert einem Superuser (und damit jedem Superuser-Key, MCP eingeschlossen) auch `core._secret` ([core/plugin.ts](../../module/core/plugin.ts#L47)), aus dem sich Geraete-Hashes und alle Signaturen ableiten (`keyed`, `grant.sign`). Heute ist `_secret` das einzige `_`-Setting.

Vorschlag: ein gemeinsamer Helfer fuer die drei Settings-Routen — App ([core/api.ts](../../module/core/api.ts#L143)), ctx ([core/api.ts](../../module/core/api.ts#L172)), Node ([cms/api.ts](../../module/cms/api.ts#L594)): Lesen und Schema lassen `_`-Keys aus, `PUT`/`DELETE` auf einen Pfad mit `_`-Segment werden abgelehnt. Ein Objekt-`PUT` auf die Ebene darueber darf `_`-Keys nicht mitueberschreiben (pruefen, ob `set()` fehlende Keys loescht). Der Settings-Editor schreibt pro Blatt und laeuft unveraendert weiter.

Grenze: das schliesst den strukturierten Weg (API, Editor, MCP), nicht den Superuser selbst — `cms.backend.superuser.db`, `.db.query`, `.db.search` und `.state` lesen die Datenbank roh, und jede Backend-Seite ist per `GET /api/cms/node/<id>/html` auch mit einem Key renderbar.

### 20. Dienst-Schluessel write-only

Schluessel externer Dienste (`core.keys.*`, AI-Provider, Telegram-Token, SMTP) muss der Superuser setzen koennen, `_` passt also nicht. Heute liest er sie aber auch im Klartext zurueck, ueber Editor und API. Vorschlag: setzen ja, zuruecklesen nur maskiert (Praefix + Laenge, wie im Request-Log).

### 21. Scope pro API-Key

Ein Key erbt die vollen Rechte seines Besitzers — bei einem Superuser inklusive roher Datenbank ueber die Backend-Module (siehe 19). Ein Scope pro Key (z.B. „nur lesen“, „ohne Superuser-Rechte“, bestimmte Api-Pfade) wuerde Maschinen-Credentials an der Wurzel begrenzen. Neues Konzept, braucht einen Entwurf: wo der Scope greift (`Access`-Pruefung in `invoke()`, Node-Access beim Rendern) und wie er im Key gespeichert wird.

### 282. Formular-Kopie an die eingegebene Adresse als Spam-Relay

Mit "Kopie an diese Adresse" (`is-recipient`) schickt die Site den Formularinhalt an die Adresse, die der
Besucher eintippt ([qino/module/cms.cont.form.fields/plugin.ts](../../module/cms.cont.form.fields/plugin.ts#L87))
— frei waehlbarer
Text an eine frei waehlbare Adresse, ueber den eigenen Mailserver. Gewollt, aber ein bekanntes Missbrauchsmuster;
Spam-Check und Intake-Limits bremsen es nur.

Vorschlag: die Kopie traegt nur einen festen Text ("Wir haben Ihre Anfrage erhalten") statt der Formularwerte,
oder sie geht erst raus, wenn die Adresse bestaetigt ist.
