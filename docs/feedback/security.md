# Security-Review: Qino-Module

Befunde aus mehreren statischen Reviews. Nichts aus [issues.md](issues.md) oder [ideas.md](ideas.md#zurueckgestellt), nichts gegen getroffene Entscheidungen (#122, keine JWKS-Prüfung, Zugriff = Nutzung).

> **Wichtig:** Aus dem Code abgeleitet, ein Angriff wurde nur reproduziert, wo „Getestet" steht. Vor einer Umsetzung Code-Link, Reproduzierbarkeit und gewünschtes Verhalten bestätigen. Erledigtes wird gelöscht, nicht als „done" markiert.

Kein vollständiger Audit: iot-Adapter, `social.*` und Client-JS wurden nur per Grep auf Senken geprüft, `mcp` nur überflogen.

**Entschieden (2026-12-16):** Schreibrecht gegenüber Superuser ist eine Sicherheitsgrenze: Ein Redaktor darf nicht zum Superuser werden können. Was `cms.cont.dbtable`/`dbrow` erreicht und erlaubt, stellt deshalb nur ein Superuser ein (`access: 1` im Modul).

| # | Befund | Schwere | Wer kann es |
| --- | --- | --- | --- |
| S3 | Passwort-Reset beendet API-Keys und OAuth-Tokens nicht, Passwort-Änderung gar nichts | mittel | wer einmal Zugang hatte |
| S16 | OAuth-Server: offene Registrierung und volle Rechte | niedrig | registrierter Client + Phishing |
| S17 | Seitenbaum zeigt jedem User URL, Name und Zeitfenster gesperrter Nodes | niedrig, falls diese Daten vertraulich sein sollen | eingeloggte User |
| A2 | Template-Referenzen `node=<id>` umgehen die Rechte des Zielknotens | mittel | Editoren eines Knotens |
| A5 | Neue Messaging-Empfänger werden ohne frischen Nachweis zum OTP-Faktor | mittel | wer eine Session hat |
| A6 | Newsletter-Massenlöschung lässt gecachte Gruppen stehen | niedrig | User mit entzogener Gruppe |
| N2 | Unterseitendefinition und Vorgabe-Modul der Liste umgehen `cms.node.access` | hoch | Editoren eines Knotens |
| N3 | Schreibrecht führt zu JavaScript im App-Origin | hoch | Editoren eines Knotens |
| N4 | Jeder eingeloggte User verändert fremde KI-Agenten | hoch, wo `ai.agent` läuft | eingeloggte User |
| N5 | Agenten-Suche zeigt Nachrichten fremder Sessions | mittel | eingeloggte User; braucht Embedding-Collection |
| N6 | Neue dbtable-Felder sind standardmässig editierbar, auch für Besucher | mittel | anonym, wo ein Superuser eine öffentliche Liste einrichtet |
| N8 | Node-Settings sind für jeden Leser offen | mittel | anonym, auf öffentlichen Knoten |
| N9 | Web-Push nimmt anonym jeden Endpoint und jeden Kanal an | mittel | anonym |
| N18 | Verkleinerte Fotos verraten den Aufnahmeort | mittel | jeder Besucher |
| N10 | SMS- und Mail-Verifizierung ist nur pro Adresse begrenzt | mittel | eingeloggte User |
| N11 | Guthaben lässt sich auf MySQL und Postgres doppelt ausgeben | niedrig | User mit Guthaben, parallele Requests |
| N13 | `set_grp` im Benutzer-Panel umgeht `canManageMembers` | niedrig | Zugriff aufs Benutzer-Panel |
| N17 | Benutzer-Panel zeigt Superuser über `?id=` auch Nicht-Superusern | niedrig | Zugriff aufs Benutzer-Panel |
| N14 | Bestellbestätigung geht ungeprüft und unbegrenzt an `bill_email` | niedrig | anonym |
| N15 | SEO-Cache pro gefälschtem Host | niedrig, solange `core.hosts` leer ist | anonym |
| N16 | Nachrichten-Protokoll zeigt gültige Links zum Passwort-Zurücksetzen | niedrig | wem ein Superuser «Nachrichten» freigibt |
| M1 | KI-, Web- und Browser-API ohne Budget pro User | mittel | eingeloggte User, mit `auto_create` jeder mit einem Google-Konto |
| M2 | Platzierte IoT- und Registrierungsblöcke lassen sich von Editoren umstellen | hoch, wo platziert | Editoren eines Knotens |
| M3 | WebAuthn nimmt jede Subdomain von `rpId` als Origin | niedrig | wer eine Subdomain kontrolliert, bei leerem `core.hosts` |
| M4 | Zustimmung zu den AGB nur im Browser geprüft | niedrig | anonym |
| M8 | `suspicious` mit Gewicht 1 bleibt ohne Wirkung | mittel | anonym |
| M5 | 404-Tracking schreibt ohne Limit | niedrig | anonym |
| K1 | App-Schlüssel `core._secret` liegt in der DB | mittel | Zugriff auf DB oder Backup |
| G6b | `wp.redirects`: `is_regex` ohne ReDoS-Schutz | niedrig | Superuser (Regex-Eingabe) |
| G6d | `cms.cont.wp.register`: unverifizierte E-Mail direkt in `usr_contact` | mittel | anonym (Registrierung) |
| G6q | `wp.consent`: `api.record.post` schreibt unbegrenzt anonym in `wp_consent_log` | niedrig | anonym |
| G6y | `wp.password`: Seitenpasswort lässt sich über die Knoten-API umgehen | hoch, wo genutzt | anonym |
| G6z | `cms.backend.system.wp_backup`: Ausschlussliste kennt neuere Tabellen mit Codes nicht | niedrig | Superuser (Export) |
| G6x | `wp.workflow`: `pending_review`-Seiten für eingeloggte Nicht-Editoren lesbar | mittel | eingeloggte User |
| G7a | `cms.frontend`: `api.feedback` offen für jeden `Access.USER` ohne Edit-Recht & Rate-Limit | mittel | eingeloggte User |
| G7g | `cms.versions`: `publish-node` erlaubt beliebigen Editoren unbegrenzte permanente SQL-Views | mittel | Editor einer einzelnen Seite |

### S3. Passwort-Reset beendet API-Keys und OAuth-Tokens nicht, Passwort-Änderung gar nichts

Der Reset meldet Sessions und Remember-me-Geräte ab ([cms.cont.password_reset/plugin.ts](../../module/cms.cont.password_reset/plugin.ts#L16)), aber API-Keys und OAuth-Tokens (Refresh 30 Tage) bleiben gültig. Passwort ändern im Konto ([core/api.ts](../../module/core/api.ts#L105)) oder durch einen Admin ([cms.backend.users/nodeApi.ts](../../module/cms.backend.users/nodeApi.ts#L72)) beendet gar nichts.

Vorschlag: `logoutEverywhere(app, usrId, { keep?: Ctx, credentials?: boolean })` in [login.ts](../../module/core/lib/auth/login.ts) neben `logout()`. Beendet Sessions und Remember-me (ausser `keep`) und feuert `auth:logout` `{ usrId, credentials }`; bei `credentials` löschen `auth.api_keys` und `oauth_server` ihre Keys/Tokens. Das Passwort setzt weiterhin der Aufrufer (der Rehash beim Login darf nicht abmelden). Reset und Admin rufen mit `credentials: true`, die Konto-Änderung mit `keep: ctx`.

### S16. OAuth-Server: offene Registrierung und volle Rechte

`dynamicRegistration` ist per Default an ([oauth_server/plugin.ts](../../module/oauth_server/plugin.ts#L13)); jeder kann einen Client mit beliebigem Namen und zulässiger Redirect-URL registrieren ([mod.ts](../../module/oauth_server/mod.ts#L134)). Ein bewilligtes Token hat alle Rechte des Users, was die Consent-Seite ausdrücklich sagt ([mod.ts](../../module/oauth_server/mod.ts#L120), [view.ts](../../module/oauth_server/lib/view.ts#L39)). Das ermöglicht Phishing für Superuser-Tokens mit 30 Tagen Refresh, falls ein Superuser zustimmt.

Ob offene Registrierung und volle User-Rechte zulässig sind, als OAuth-Vertrauensmodell entscheiden; erst daraus folgen Änderungen an Registrierung oder Token-Rechten.

### S17. Seitenbaum zeigt jedem User URL, Name und Zeitfenster gesperrter Nodes

`GET /api/cms/tree` braucht nur `Access.USER` und listet mit `access: 0` alle Nodes ([api-exports.ts](../../module/cms/api-exports.ts#L61)). `nodeToJson()` verbirgt nur den Titel; `url`, `name`, `module` und `onlineStart/End` gehen mit ([api-exports.ts](../../module/cms/api-exports.ts#L11)). Ein normaler User sieht so Struktur und URLs geschützter Bereiche.

Falls diese Metadaten vertraulich sein sollen: für Nodes ohne Zugriff nur `id`, `numChildren` und `myaccess` liefern. Die bisherige Baumansicht zeigt solche Nodes absichtlich an; nur der Titel wird maskiert.

### A2. Template-Referenzen `node=<id>` umgehen die Rechte des Zielknotens

`resolveNodeSpec()` löst eine numerische ID ohne Rechteprüfung auf ([cms.templateParser/render.ts](../../module/cms.templateParser/render.ts#L68)). Text, Titel, Bild und Inhalte des fremden Knotens werden gelesen, fehlende Texte angelegt und Inhalte darunter eingefügt. Wer einen Knoten mit Template editieren darf, liest damit private Knoten und schreibt in sie.

Vorschlag: für fremde Knoten `isReadable()` vor dem Lesen und `access() >= 2` vor dem Anlegen; gleich für text/link/image/cont.

### A5. Neue Messaging-Empfänger werden ohne frischen Nachweis zum OTP-Faktor

Web-Push-Abo ([messaging.webpush/plugin.ts](../../module/messaging.webpush/plugin.ts#L45-L58)) lässt sich noch mit der Session allein verknüpfen (`messaging.sms` und `messaging.telegram` verlangen inzwischen `requireStepUp: true`). Mit `auth.otp` ist ein Code an diesen neuen Empfänger danach ein frischer Step-up ([auth.otp/mod.ts](../../module/auth.otp/mod.ts#L28)) — er erlaubt Passwortwechsel oder API-Keys. Eine gestohlene, aber nicht frische Session wird so voll.

Vorschlag: neuen Empfänger nur mit frischem Nachweis eines bisherigen Faktors verknüpfen, oder erst dann als Login-Faktor werten.

### A6. Newsletter-Massenlöschung lässt gecachte Gruppen stehen

`Usr.grps()` folgt Änderungen über `DbTable` ([rows.ts](../../module/core/lib/rows.ts#L94)). Das Entfernen vieler Mitglieder im Newsletter-Panel schreibt aber per rohem SQL ([render.ts](../../module/cms.backend.newsletter/render.ts#L509)), ohne Events; dort gilt die Gruppe weiter, solange die Row lebt (gleiche Ursache wie #292 in [issues.md](issues.md)).

### N2. Unterseitendefinition und Vorgabe-Modul der Liste umgehen `cms.node.access`

*`childXML` getestet 2026-12-19: ein Editor bekommt die Modulverwaltung und kann Module aus vorhandenen Stores installieren. [sites](../../ops/sites/lib/owner.ts) sperrt die Superuser-Module selbst, sonst ist es offen.*

Ein Editor kann in `childXML` ([Node.ts](../../module/cms/lib/Node.ts#L581)) oder als „default module“ von [cms.cont.items](../../module/cms.cont.items/plugin.ts#L34) ein Backend-Panel eintragen. Der Knoten entsteht mit der nächsten Unterseite bzw. beim Anzeigen der leeren Liste, und Stufe 1 genügt zum Benutzen. Eine Prüfung beim Anlegen genügt nicht: Legt ein Superuser die Unterseite an, entsteht das Modul trotzdem.

Verworfen (2026-12-17): in der Settings-API alle Werte nach Modulnamen absuchen. Der Kern deutet keine Werte fremder Einstellungen.

### N3. Schreibrecht führt zu JavaScript im App-Origin

*Getestet.*

`cms.cont.html` lässt seinen Code bewusst schon mit WRITE bearbeiten; wer einer Gruppe nicht traut, soll ihr Recht auf das Modul senken ([api.ts](../../module/cms.cont.html/api.ts#L11-L16)). Das Skript läuft bei jedem Besucher, auch bei Superusern. Zudem bekommt, wer mit WRITE einen Block oder eine Seite anlegt, darauf automatisch Stufe 3 ([api.ts](../../module/cms/api.ts#L378), [api.ts](../../module/cms/api.ts#L308)); eine Einschränkung auf ADMIN hielte also nicht.

Vorschlag: `cms.cont.html` setzt `cms.node.access` auf 2 ([ACCESS.md](../../module/cms/ACCESS.md)) und verlangt für den Code ADMIN. Die Modul-Stufe deckelt auch die 3 des Erstellers; Code schreiben dann nur noch Superuser und Gruppen, denen `cms.accessRules` es erlaubt. Das nimmt Redaktoren den HTML-Block und braucht deshalb eine Entscheidung.

Tobias: Nein, schlecht, das modul ist auch für sonstige editoren nicht nur für admins. eine andere lösung muss her wie z.B. den output zu sanitizen.

### N4. Jeder eingeloggte User verändert fremde KI-Agenten

*API-Aufrufe getestet, ein Modelllauf nicht.*

„Anyone signed in may talk with any agent, and change it" ([api.ts](../../module/ai.agent/api.ts#L10)): Rolle und Tools ändern ([api.ts](../../module/ai.agent/api.ts#L51)) und Erinnerungen anlegen ([api.ts](../../module/ai.agent/api.ts#L77)), Letzteres ohne Prüfung auch bei von Modulen deklarierten Agenten. Beides landet im Systemprompt ([context.ts](../../module/ai.agent/lib/context.ts#L79)). Der Agent handelt mit den Rechten dessen, der die Session führt; pflanzt ein normaler User Anweisungen ein und spricht danach ein Superuser mit dem Agenten, laufen sie mit Superuser-Rechten. Das ist gespeicherte Prompt Injection über eine Rechtegrenze.

Vorschlag: Agenten und ihre Erinnerungen bekommen einen Besitzer, ändern dürfen nur er und Superuser; Erinnerungen aus Sessions getrennt behandeln, weil auch ein Gespräch sie füllen kann.

### N5. Agenten-Suche zeigt Nachrichten fremder Sessions

*Aus dem Code; im Test fehlte die Embedding-Collection.*

Sessions gehören dem, der sie begonnen hat, „nobody else sees it" ([api.ts](../../module/ai.agent/api.ts#L10)). `POST /api/ai.agent/agent/:agent/search` liefert aber jedem eingeloggten User Text aus allen Sessions des Agenten ([api.ts](../../module/ai.agent/api.ts#L88), [search.ts](../../module/ai.agent/lib/search.ts#L18)), samt Tool-Ergebnissen, falls diese mit indexiert werden (prüfen).

Vorschlag: Über die API nur die Sessions des Fragenden durchsuchen. Ob der Agent selbst weiter alles findet, ist getrennt zu entscheiden, sonst erfragt man es über ihn.

### N6. Neue dbtable-Felder sind standardmässig editierbar, auch für Besucher

*Aus dem Code; ein bestehender Test zeigt das Update ohne Login ([dbtable.test.ts](../../module/cms.cont.dbtable/tests/dbtable.test.ts#L72)).*

„Who may see the list may use it" ([plugin.ts](../../module/cms.cont.dbtable/plugin.ts#L196)), und das Widget legt eigene Spalten mit `edit: true` an ([plugin.ts](../../module/cms.cont.dbtable/plugin.ts#L316)). Auf einer öffentlichen Seite kann damit nach dem Hinzufügen eines Felds jeder Besucher jede erreichbare Zeile ändern.

Vorschlag: `edit` per Default aus; die Regel selbst bleibt.

### N8. Node-Settings sind für jeden Leser offen

*Getestet: anonymes Lesen eines gesetzten `where`.*

`GET /api/cms/node/:node/settings` läuft unter `nodeRead` ([api.ts](../../module/cms/api.ts#L613)), auch `shape` liefert sie. Sichtbar werden etwa die Empfänger-Adressen von Formularen ([plugin.ts](../../module/cms.cont.form/plugin.ts#L16)), das SQL von dbtable sowie Secrets in Dashboard-Blöcken: Klartext-IMAP-Passwort in [dashboard.mail/plugin.ts#L19](../../extras/cms.cont.dashboard.mail/plugin.ts#L19) und private iCal-URLs in [dashboard.calendar/plugin.ts#L21](../../extras/cms.cont.dashboard.calendar/plugin.ts#L21).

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

### N13. `set_grp` im Benutzer-Panel umgeht `canManageMembers`

*Aus dem Code.*

Das Gruppen-Panel lässt Mitglieder nur von Superusern und Gruppenmitgliedern verwalten ([nodeApi.ts](../../module/cms.backend.groups/nodeApi.ts#L7)); `set_grp` im Benutzer-Panel prüft das nicht ([nodeApi.ts](../../module/cms.backend.users/nodeApi.ts#L76)) und nimmt auch sich selbst in jede Gruppe auf. Praktisch gering, weil dasselbe Panel die Passwörter von Nicht-Superusern setzt. Aber die Regel gilt nur an einer von zwei Stellen.

Vorschlag: dieselbe Prüfung, oder die Regel als überflüssig streichen.

### N17. Benutzer-Panel zeigt Superuser über `?id=`

*Aus dem Code.*

Die [Liste](../../module/cms.backend.users/parts/list.ts#L35) blendet Superuser für alle anderen aus, die API lehnt [Änderungen an ihnen](../../module/cms.backend.users/nodeApi.ts#L17) ab. Die [Detailansicht](../../module/cms.backend.users/plugin.ts#L227) und der Teil [`contacts`](../../module/cms.backend.users/plugin.ts#L173) prüfen das nicht: Mit der ID in der Adresse sieht man Namen, Adressen, Gruppen und die Karten der anderen Module.

Vorschlag: dieselbe Bedingung wie in der Liste, sonst „User not found.“

### N14. Bestellbestätigung geht ungeprüft und unbegrenzt an `bill_email`

*Aus dem Code.*

Die Adresse setzt der Besucher (`PUT cart/party`, [api.ts](../../shop/cms.shop/api.ts#L194)), die Bestätigung geht bei jeder Bestellung dorthin ([plugin.ts](../../shop/cms.shop.mail/plugin.ts#L49)), mit von ihm gewählten Adressfeldern im Text (escaped). Die Site verschickt so Mails an fremde Adressen. Dasselbe Muster wie #282 unten.

Vorschlag: Limit pro Client oder IP über das `suspicious`-Signal; bei Bedarf Spam-Check wie beim Formular.

### N15. SEO-Cache pro gefälschtem Host

*Aus dem Code.*

`robots.txt` und `sitemap.xml` cachen pro `origin` ohne Eviction ([plugin.ts](../../module/seo/plugin.ts#L36)). Solange `core.hosts` leer ist, wird jeder Host angenommen ([plugin.ts](../../module/core/plugin.ts#L183)); jeder neue baut die ganze Sitemap und bleibt im Speicher.

Vorschlag: Cache unabhängig vom Host halten und die Basis beim Ausliefern einsetzen, oder die Einträge begrenzen.

### N16. Nachrichten-Protokoll zeigt gültige Links zum Passwort-Zurücksetzen

Jeder Versand landet mit vollem Text im Protokoll, auch der Reset-Link ([cms.cont.password_reset/nodeApi.ts](../../module/cms.cont.password_reset/nodeApi.ts#L50), 60 Minuten gültig) und die Codes von `auth.otp` ([mod.ts](../../module/auth.otp/mod.ts#L12)). Wer die Seite `cms.backend.superuser.messaging` sieht, kann für ein fremdes Konto, auch einen Superuser, einen Reset anfordern und den Link dort öffnen. Aus dem Code gelesen, nicht durchgespielt.

### M1. KI-, Web- und Browser-API ohne Budget pro User

*Aus dem Code.*

`ai.api` gibt jedem eingeloggten User Text, Bilder, Musik und Sprache mit frei gewähltem Modell ([api.ts](../../module/ai.api/api.ts#L7)), `ai.web` sucht und crawlt bis 100 Seiten pro Aufruf ([plugin.ts](../../module/ai.web/plugin.ts#L53)). Mit `auto_create` bei einem OAuth-Provider ([plugin.ts](../../module/auth.oauth/plugin.ts#L98)) ist „eingeloggt" jeder mit einem Konto dort. Die Kosten der Site sind dann nach oben offen. `browser` ist seit 2026-11-10 auf 5 offene Seiten pro User begrenzt ([api.ts](../../module/browser/api.ts#L11)), allerdings mit TOCTOU-Race vor `set()` ([api.ts#L77-L84](../../module/browser/api.ts#L77-L84)), sodass parallele `open`-Requests das Limit umgehen können.

Zu entscheiden: bleibt „eingeloggt = darf Kosten verursachen" die Regel? Falls nein, ein Budget pro User (aus `ai.stats` gerechnet) oder ein Recht auf die Kosten-Verben.

### M2. Platzierte IoT- und Registrierungsblöcke lassen sich von Editoren umstellen

*Aus dem Code.*

Einfügen können diese Blöcke nur noch Superuser (`access: 2`). Steht einer da, ändert ein Editor aber seine Einstellungen: bei `cms.cont.iot.values` den Provider (0 = alle Entitäten aller Provider, [plugin.ts](../../iot/cms.cont.iot.values/plugin.ts#L10)), bei `cms.cont.iot.command` das Kommando ([plugin.ts](../../iot/cms.cont.iot.command/plugin.ts#L36)), bei `cms.cont.iot.chart` den Datenpunkt ([plugin.ts](../../iot/cms.cont.iot.chart/plugin.ts#L60)), bei `cms.cont.wp.register` die Gruppe neuer Konten und die Freigabe ([plugin.ts](../../wp/cms.cont.wp.register/plugin.ts#L58)) und damit den Weg in jede Gruppe.

Vorschlag: `access: 1` statt 2, wie bei `cms.cont.dbtable`.

### M3. WebAuthn nimmt jede Subdomain von `rpId` als Origin

*Aus dem Code.*

`expectedOrigins` nimmt den Origin des Requests, wenn sein Host `rpId` ist oder darunter liegt ([plugin.ts](../../module/auth.webauthn/plugin.ts#L52)). Wer eine Subdomain kontrolliert, lässt dort eine Passkey-Bestätigung erzeugen und reicht sie mit gefälschtem `Host` an die App weiter; das geht, solange `core.hosts` leer ist (siehe N15). Die Subdomain-Regel ist laut Test gewollt („passes under rpId").

Vorschlag: nur `rpId` selbst, den Host von `core.url` und `core.hosts` zulassen. Sites mit mehreren Subdomains müssten diese dann in `core.hosts` führen, was der Host-Guard ohnehin will.

### M4. Zustimmung zu den AGB nur im Browser geprüft

*Aus dem Code.*

`cms.cont.shop.accept` ist eine `required`-Checkbox im Formular ([plugin.ts](../../shop/cms.cont.shop.accept/plugin.ts#L8)); `POST cart/order` erfährt nichts davon. Eine Bestellung über die API kommt ohne Zustimmung durch, und die Bestellung hält nicht fest, dass zugestimmt wurde.

Vorschlag: die Checkbox schreibt per `cart/data` (`{ accepted: … }`) in die Bestellung, das Modul prüft es in `shop:order-check`. Braucht Client-Code in `cms.cont.shop.buy`, deshalb nicht nebenbei gemacht.

### M6. Fremde Links in Mails sehen aus wie eigene

*Getestet, 2026-12-25 (stehtrum.ch, mit `shorturl`).*

[rewriteLinks](../../module/messaging/lib/links.ts) kürzt jede URL im Nachrichtentext, auch solche, die ein Besucher getippt hat. Aus `https://boese.example/twint` in einer Nachricht wird in der Mail `https://<eigene-site>/s/…`: Der Empfänger sieht unsere Adresse und landet auf der fremden Seite. Betrifft alles, was Eingaben von Besuchern weitermailt.

Umweg: [stehtrum.ch](../../../../projects/stehtrum.ch/module/market/lib/mail.ts) entfernt `https://` aus fremden Texten. Vorschlag: nur Links kürzen, die auf die eigene Site zeigen, oder der Aufrufer sagt, welcher Teil des Textes von aussen kommt (`vars`, siehe „Possible extensions" im [README](../../module/messaging/README.md)).

### M7. Kleine Bilder mit riesigem Speicherbedarf, PDF an Ghostscript

*Gemessen, 2026-12-25 (stehtrum.ch, IM6).*

[magick.run](../../module/core/lib/transform/magick.ts) begrenzt die Zahl der Prozesse, nicht deren Speicher: Ein gültiges PNG von 17 KB (8000×8000, 1 Bit) belegt beim Verkleinern 732 MB. Zwei gleichzeitig reichen für die 1 GB eines Dienstes auf s4. Mit `-limit memory 192MiB -limit map 192MiB` vor der Datei sind es 105 MB (Rest über die Platte), `-define jpeg:size=…` macht ein 50-MP-JPEG zusätzlich 2,5× schneller. Betrifft jede Site, auf der Fremde Bilder hochladen.

`FORMATS` lässt ausserdem PDF zu, ImageMagick startet dafür Ghostscript, auch bei Uploads, die ein Foto sein sollen.

Umweg: [items.ts](../../../../projects/stehtrum.ch/module/market/lib/items.ts) übergibt die Limits als `preArgs` und weist PDF ab. Vorschlag: Limits als Vorgabe in `run()`, und eine Option, welche Formate der Aufrufer erwartet.

### M8. `suspicious` mit Gewicht 1 bleibt ohne Wirkung

*Gemessen, 2026-12-25 (stehtrum.ch).*

[gate()](../../module/security/lib/guard.ts#L82) löscht eine Adresse, deren Stärke unter 1 liegt, bei ihrer nächsten Anfrage. Eine Meldung mit Gewicht 1, dem Standard, ist nach einer Millisekunde bei 0,99… und damit weg: 12 Meldungen mit je einer Anfrage dazwischen ergeben nichts, mit Gewicht 1,5 ergeben sie 18. Wirkungslos sind damit z. B. [cms.cont.password_reset](../../module/cms.cont.password_reset/nodeApi.ts#L25), [cms.cont.newsletter](../../module/cms.cont.newsletter/plugin.ts#L96), [oauth_server](../../module/oauth_server/mod.ts#L101), [cms.cont.sites.signup](../../ops/cms.cont.sites.signup/nodeApi.ts#L82) und [core/api.ts](../../module/core/api.ts#L72). Fehlgeschlagene Logins (Gewicht 2) zählen richtig.

Umweg: eigene Grenze pro Adresse in [limit.ts](../../../../projects/stehtrum.ch/module/market/lib/limit.ts). Vorschlag: erst weit unter 1 löschen (z. B. 0,1) und unter 1 ohne Wartezeit durchlassen.

### M5. 404-Tracking schreibt ohne Limit

*Aus dem Code.*

Jede 404-Antwort schreibt eine Zeile in `m_error_report` ([plugin.ts](../../module/error_report/plugin.ts#L179)), anders als die Browser-Reports ohne Intake-Limit. Ein Scanner füllt die Tabelle beliebig. Seit 2026-11-10 wartet die Antwort wenigstens nicht mehr auf die Zeile; das Intake-Limit zählt jetzt pro IP und App statt pro Client (der ohne Cookie jedes Mal neu war).

Vorschlag: dasselbe Limit pro IP, aber mit eigenem Zähler, damit eine Seite mit vielen fehlenden Bildern die JS-Reports nicht verdrängt.

Dazu fehlt ein Ablauf: `m_error_report` wird nur von Hand geleert, die Zeilen samt IP-Adresse bleiben für immer, während `core:logs` das Protokoll nach 30 Tagen löscht. Umweg: [stehtrum.ch](../../../../projects/stehtrum.ch/module/market/lib/account.ts) löscht sie täglich selbst (2026-12-25). Vorschlag: `cleanLogs` oder ein eigener Job im Modul mit derselben Frist.

### K1. App-Schlüssel `core._secret` liegt in der DB

*Aus dem Code, 2026-12-07 (Krypto-Durchgang; Session-Tokens und `cid` werden seither nur noch als Digest gespeichert).*

Der Schlüssel für alle dauerhaften HMAC-Signaturen wird beim ersten Start erzeugt und in den Settings gespeichert ([plugin.ts](../../module/core/plugin.ts#L150)). Wer die DB oder ein Backup hat, fälscht damit Datei-Freigaben, Abmeldelinks, Kurz-URLs und Tracking-Links. Nach der Token-Umstellung ist das die grösste Lücke, die ein DB-Leck noch öffnet.

Vorschlag: den Schlüssel aus der Umgebung oder einer Datei ausserhalb der DB beziehen, die DB nur als Rückfall, wenn nichts gesetzt ist; bestehende Sites laufen so unverändert weiter. Neue Konvention, braucht eine Entscheidung.

### G6b. `wp.redirects`: `is_regex` ohne ReDoS-Schutz
- [wp.redirects/plugin.ts](../../wp/wp.redirects/plugin.ts#L23): `is_regex` kompiliert beliebige Regexes (von Superusern angelegt) ohne Laufzeit-/Komplexitätsgrenze gegen katastrophales Backtracking.

### G6d. `cms.cont.wp.register`: Unverifizierte E-Mail direkt in `usr_contact`
- [cms.cont.wp.register/plugin.ts](../../wp/cms.cont.wp.register/plugin.ts#L37-L54): Schreibt die ungeprüfte Registrierungs-E-Mail direkt in `usr_contact` (Vertrag in [contacts.ts](../../module/core/lib/contacts.ts#L8): dort stehen nur verifizierte Adressen).

### G6q. `wp.consent`: `api.record.post` schreibt unbegrenzt anonym in `wp_consent_log`
- [wp.consent/plugin.ts](../../wp/wp.consent/plugin.ts#L47-L66): Öffentlicher POST-Endpunkt (`Access.PUBLIC`) ohne Rate-Limit oder Zeilen-Cap; bei aktivem `logConsent` kann jeder anonyme Client die Tabelle mit 2-KB-Zeilen fluten (analog zu M5).


### G6x. `wp.workflow`: `pending_review`-Seiten für eingeloggte Nicht-Editoren lesbar
- [wp.workflow/plugin.ts](../../wp/wp.workflow/plugin.ts#L62-L65): `node:access` prüft `e.access === 1 && !e.user` — anonyme Besucher werden gesperrt, aber eingeloggte Benutzer mit Leserecht (`access === 1`) sehen `pending_review`-Seiten.

### G6y. `wp.password`: Seitenpasswort lässt sich über die Knoten-API umgehen
- **Getestet:** Die Sperre hängt an `route` und lässt `api/` durch ([wp.password/plugin.ts](../../wp/wp.password/plugin.ts#L24)). Der Knoten selbst bleibt öffentlich, also liefern `GET api/cms/node/<id>/html` und `…/text/main` den Inhalt anonym mit 200, während die Seite 401 zeigt. IDs sind fortlaufend. Sauber wäre die Sperre in `node:access` (wie [wp.workflow](../../wp/wp.workflow/plugin.ts#L41)); dann muss die Passwort-Maske auch bei Zugriff 0 erscheinen.

### G6z. `cms.backend.system.wp_backup`: Ausschlussliste kennt neuere Tabellen mit Codes nicht
- [wp_backup/plugin.ts](../../wp/cms.backend.system.wp_backup/plugin.ts#L12): Ausgeschlossen wird namentlich. `cms_booking.token` (Storno-Links) und `webauthn_credential` landen im Export; jede neue Tabelle mit Geheimnissen ebenso, bis jemand die Liste nachführt.

### G7a. `cms.frontend`: `api.feedback` offen für jeden `Access.USER` ohne Edit-Recht & Rate-Limit
- [cms.frontend/plugin.ts](../../module/cms.frontend/plugin.ts#L137-L179): Jeder eingeloggte Benutzer kann `cms.feedback.email` auslesen (`GET`) und unbegrenzt E-Mails an diese Adresse auslösen (`POST`).

### G7g. `cms.versions`: `publish-node` erlaubt beliebigen Editoren unbegrenzte permanente SQL-Views
- [cms.versions/plugin.ts](../../module/cms.versions/plugin.ts#L78-L88), [serverInterface.ts](../../module/cms.versions/serverInterface.ts#L10-L23), [Vers.ts](../../module/cms.versions/lib/Vers.ts#L97-L119): `POST /api/cms.versions/publish-node` (`Access.USER`) übergibt beliebige `toSpace`/`fromSpace`/`fromLog`-Werte an `ensureView()`. Jeder Benutzer mit Edit-Recht auf einer einzelnen Seite kann beliebig viele permanente `_vers_0_space_<N>_<table>`-Views in der DB anlegen und `dbState(db).views` im RAM unbegrenzt wachsen lassen.

---

### N18. Verkleinerte Fotos verraten den Aufnahmeort

Getestet (25.12.2026): Ein JPEG mit GPS-Angaben über `dbFiles.add()` abgelegt und mit `w: 300, fmt: "jpg"` abgerufen, das ausgelieferte Bild enthält Breite und Länge unverändert. [magick.run](../../module/core/lib/transform/magick.ts#L75) wird von [imageResize](../../module/core/lib/transform/transformers/imageResize.ts#L40) ohne `-strip` aufgerufen. Das Original trägt die Angaben ohnehin. Kritisch, sobald Besucher Fotos von zu Hause hochladen.

Vorschlag: beim Verkleinern Metadaten entfernen, das Farbprofil behalten, und beim Hochladen eine Möglichkeit, das Original zu bereinigen. Umweg: [items.ts](../../../../projects/stehtrum.ch/module/market/lib/items.ts) rechnet jedes Foto selbst neu.

## Weitere Security-Issues (aus Code-Reviews)

| Issue | Wichtigkeit | Aufwand | Punkte | Zeilen Code |
| --- | ---: | ---: | ---: | ---: |
| 256. Manche Outbound-Aufrufe umgehen `safeFetch` | **** | *** | 12 | +90 |
| 263. Datei-Transformationen haben keine harten Limits | **** | *** | 12 | +110 |
| 332. Coupon: Double-Spend + Lost-Update auf `shop_coupon.value` | *** | ** | 12 | +15 |
| 44. App-Pfad-Policy ist zu grob und nur lexikalisch | ***** | **** | 10 | +100 |
| 264. Multipart-Uploads landen vollständig im Speicher | **** | **** | 8 | +160 |

### 256. Manche Outbound-Aufrufe umgehen `safeFetch`

`safeFetch()` ist inzwischen solide: Verbindung auf die geprüfte IP gepinnt, Redirects neu geprüft, `100.64.0.0/10` und IPv6-Sonderbereiche abgedeckt ([fileStream.ts](../../module/core/lib/fileStream.ts#L93), [fileStream.ts](../../module/core/lib/fileStream.ts#L147)).

Offen: Aufrufer mit direktem `fetch` — AI, OAuth, Übersetzung, der Domain-Monitor, der Redirects einer eingegebenen Domain ohne `safeFetch` folgt ([check.ts](../../ops/cms.backend.domain_monitor/lib/check.ts#L259); Scan-Fund vom 2026-09-29), sowie [dashboard.calendar/plugin.ts#L47](../../extras/cms.cont.dashboard.calendar/plugin.ts#L47) (ruft editor-editierbare `urls` direkt ohne `safeFetch` ab). Feste Provider-URLs sind weniger kritisch als frei wählbare Ziele.

Vorschlag: Aufrufe mit nicht vertrauenswürdigen Zielen über `safeFetch`; Timeouts, Grössenlimits und erlaubte Ziele pro Dienst.

### 263. Datei-Transformationen haben keine harten Limits

Öffentliche `dbFile`-URLs akzeptieren beliebig grosse Werte für Dimension, Seite, Frame, Zoom, DPR und Qualität ([DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L333)). Jeder Wert erzeugt einen Cache-Eintrag und kann externe Prozesse starten.

Schon vorhanden: geteilte laufende Jobs, globale Parallelitätsgrenze ([limit.ts](../../module/core/lib/transform/limit.ts)), Pipeline-Timeout ([FileTransformer.ts](../../module/core/lib/transform/FileTransformer.ts#L52)), `DbFile.url()` auf `TransformOptions` + Grant begrenzt ([DbFileManager.ts](../../module/core/lib/DbFileManager.ts#L191)).

Offen: Obergrenzen, Cache-Quota mit Eviction, Abbruch mit dem Request, kurzes Negativ-Caching bei Fehlern ([FileTransformer.ts](../../module/core/lib/transform/FileTransformer.ts#L118)) sowie `limited()`-Abdeckung für [tryCommand.ts#L11](../../module/core/lib/transform/tryCommand.ts#L11) (`inkscape`/`rsvg`/`pandoc`/`pdftotext`), `pngquant`, `scour`, `svgo` und `magick.identify`.

Gemessen, 2026-12-26 (zwei Sites in einem Prozess, 1 GB und ein Kern wie auf s4): 30 gleichzeitige anonyme Anfragen nach neuen Grössen eines 12-MP-Fotos beenden den ganzen Dienst. Mit `identify` in der Warteschlange blieb er bei 245 MB. Dort darf es aber nicht einfach hinein: [imageData.ts](../../module/cms.image/imageData.ts#L41) wartet beim Rendern der Seite darauf und stünde hinter laufenden Umwandlungen an. Vorschlag: eine eigene Warteschlange für `identify`.

[ops/sites](../../ops/sites/lib/limits.ts) löscht den Zwischenspeicher einer Site, wenn er zu gross wird; in anderen Apps wächst er weiter.

### 332. Coupon: Double-Spend + Lost-Update auf `shop_coupon.value`

Der Deckel wird beim Berechnen aus `coupon.value` gelesen ([cms.shop.coupon/plugin.ts#L44](../../shop/cms.shop.coupon/plugin.ts#L44)), der Abzug erfolgt erst bei `shop:ordered` als Read-Modify-Write (`Math.max(0, value - spent)`, [L72-L75](../../shop/cms.shop.coupon/plugin.ts#L72-L75)). Zwei parallele `place()` bekommen beide den vollen Rabatt. Vorschlag: atomarer Abzug im `UPDATE` + Deckelprüfung beim Einfügen (vgl. N11).

### 44. App-Pfad-Policy ist zu grob und nur lexikalisch

`assertAllowedPath()` erlaubt App-Root und alle Modulverzeichnisse ([App.ts](../../module/core/lib/App.ts#L233-L241)), und `fileEditor.save` nutzt dieselbe Policy zum Schreiben ([fileEditor/plugin.ts](../../module/fileEditor/plugin.ts#L22)). Lesen, Editieren und Installieren sind damit nicht getrennt.

Zudem prüfen `assertAllowedPath()` und `pubPath()` nur den Pfadstring, nicht den realen Pfad ([App.ts](../../module/core/lib/App.ts#L233-L241), [Ctx.ts](../../module/core/lib/ctx/Ctx.ts#L124)): Ein Symlink kann nach aussen zeigen. Der Root selbst wird wegen `root + sep` abgelehnt.

Vorschlag: drei Policies (`assertPublicPath`, `assertEditablePath`, `assertInstallPath`) mit `realPath()`-Roots. Bei neuen Dateien den realen Parent prüfen; ein offenes Handle verkleinert das TOCTOU-Fenster. Roots nach dem Modul-Init einmal berechnen und cachen (früher Issue 165).

### 264. Multipart-Uploads landen vollständig im Speicher

`ReqBody` begrenzt die Gesamtgrösse, ruft dann aber `formData()` auf — der ganze Body inklusive Dateien liegt im Speicher ([ReqBody.ts](../../module/core/lib/ctx/ReqBody.ts#L73)). Das spätere Spooling kopiert nur das gepufferte `File` auf Disk.

Vorschlag: Streaming-Multipart-Parser, der Dateien direkt in Tempfiles schreibt. Gesamtgrösse, Einzeldatei, Anzahl Dateien/Felder und Zeit getrennt begrenzen; Cleanup wie bisher pro Request.

Gemessen, 2026-12-26 (gleicher Aufbau): 40 gleichzeitige anonyme Uploads zu 19 MB beenden den Dienst. Umweg im Baukasten: `Intake` in [ops/sites](../../ops/sites/lib/limits.ts) lässt nur eine begrenzte Menge gleichzeitig herein. Andere Apps haben keine solche Grenze.

### Weitere Einzel-Funde (Sanitizer, Zugriff, OOM)

- **Chunked `res.arrayBuffer()` ohne Streaming-Limit vor Grössenprüfung:** [ai.web/readers/fetch.ts#L28-L31](../../module/ai.web/readers/fetch.ts#L28-L31), [uncdn/plugin.ts#L66-L67](../../module/uncdn/plugin.ts#L66-L67).
- **Sanitizer / Style-Injection / Zugriffsprüfungen:** [cms.cont.image/plugin.ts#L35-L39](../../module/cms.cont.image/plugin.ts#L35-L39) & [cms.cont.iframe/plugin.ts#L19-L22,L33](../../module/cms.cont.iframe/plugin.ts#L19-L22) (`cssLen`), [cms.cont.login.password/plugin.ts#L60-L61](../../module/cms.cont.login.password/plugin.ts#L60-L61) / [cms.cont.trash/plugin.ts#L14-L21](../../module/cms.cont.trash/plugin.ts#L14-L21) (`isReadable`/Denylist), [fin.hosting/mod.ts#L103-L133](../../fin/fin.hosting/mod.ts#L103-L133) (Alias-Owner-Wechsel umgeht Abo-Check), [cms.cont.wp.reviews/plugin.ts#L13-L25](../../wp/cms.cont.wp.reviews/plugin.ts#L13-L25) (anonyme Produkt-Bewertungen ohne Honeypot, Rate-Limit oder `suspicious`-Meldung — unbegrenztes Schreiben in `wp_product_review`, anders als `wp.comments`), [wp.workflow/plugin.ts#L119-L135](../../wp/wp.workflow/plugin.ts#L119-L135) (Level-2-Editor kann `author_id` umsetzen und `pending_review` selbst freigeben), [cms.cont.not_found/plugin.ts#L71](../../module/cms.cont.not_found/plugin.ts#L71) & [cms.backend.cms.redirects/render.ts#L66](../../module/cms.backend.cms.redirects/render.ts#L66) (Redirect-Zielprüfung per Denylist statt `https?`-Allowlist), [cms/plugin.ts#L94-L103](../../module/cms/plugin.ts#L94-L103) (`cmsPageFile`-Upload spoolt vor Auth-/Origin-Check, kein CSRF-Token, 500 bei unbekanntem `replace`-Slot), [oauth_server/lib/view.ts#L10-L29](../../module/oauth_server/lib/view.ts#L10-L29) (`loginPage` ohne `X-Frame-Options: DENY`).
- **Unescaped HTML / CSS-Injection im Core-Client-JS:** [stepUpDialog.js#L40](../../module/core/pub/js/stepUpDialog.js#L40) & [stepup.js#L10](../../module/core/pub/stepup.js#L10) (ungeescapte `t`-Strings in `innerHTML`), [c1/fix/contextMenu.mjs#L47-L49](../../module/core/pub/js/c1/fix/contextMenu.mjs#L47-L49) (ungeescaptes `label` in `<li>` und unquotiertes `url(${icon})`).

---

## Security-Ideen & Härtung

### 19. `_`-Settings gibt keine API heraus, auch nicht dem Superuser

`GET /api/core/settings/core` liefert einem Superuser (und damit jedem Superuser-Key, MCP eingeschlossen) auch `core._secret` ([core/plugin.ts](../../module/core/plugin.ts#L61)), aus dem sich Geraete-Hashes und alle Signaturen ableiten (`keyed`, `grant.sign`). Heute ist `_secret` das einzige `_`-Setting.

Vorschlag: ein gemeinsamer Helfer fuer die drei Settings-Routen — App und ctx ([core/api.ts](../../module/core/api.ts#L31)), Node ([cms/api.ts](../../module/cms/api.ts#L616)): Lesen und Schema lassen `_`-Keys aus, `PUT`/`DELETE` auf einen Pfad mit `_`-Segment werden abgelehnt. Ein Objekt-`PUT` auf die Ebene darueber darf `_`-Keys nicht mitueberschreiben (pruefen, ob `set()` fehlende Keys loescht). Der Settings-Editor schreibt pro Blatt und laeuft unveraendert weiter.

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

### Weitere Audit-Funde (Schema, XSS, DoS, Filter-Bypass)

- **`cms.backend.system.health` & `cms.backend.system`: unescaped `data.info` per `html.raw()`** — [health/plugin.ts#L53](../../module/cms.backend.system.health/plugin.ts#L53), [system/plugin.ts#L147](../../module/cms.backend.system/plugin.ts#L147); Checks wie [newsletter/healthChecks.ts#L21,L46](../../module/cms.backend.newsletter/healthChecks.ts#L21) und [cms.backend/healthChecks.ts#L23](../../module/cms.backend/healthChecks.ts#L23) interpolieren DB-/Node-Strings ungeescaped in `info`.
- **`cms.cont.redirect`: keine Protokoll-Prüfung auf Ziel-URLs** — [redirect/plugin.ts#L29-L30,L53,L88](../../module/cms.cont.redirect/plugin.ts#L29-L30) lässt `javascript:`/`data:` in `Location` und `<a href>` durch (anders als `cms.cont.not_found/plugin.ts#L60`). Gleiches Schema-Fehlen bei `privacyUrl` in [wp.consent/plugin.ts#L36](../../wp/wp.consent/plugin.ts#L36).
- **`security/lib/betaHoneypots.ts`: ungültiges Percent-Encoding im Query-String umgeht Path-Checks** — [betaHoneypots.ts#L28-L35](../../module/security/lib/betaHoneypots.ts#L28-L35): `/?%ZZ` wirft in `decodeURIComponent` und kehrt vor `TRAVERSAL_RE`/`EXPLOIT_RE` auf `appPath` zurück.
- **`auth.webauthn`: unauthentifiziertes `POST /login/challenge` ohne Limit** — [auth.webauthn/plugin.ts#L219-L232](../../module/auth.webauthn/plugin.ts#L219-L232) schreibt pro anonymem Request eine Zeile in `webauthn_challenge` (Cleanup nur stündlich).
- **`cms.backend.groups`: `delete` und `save` umgehen `canManageMembers`** — [cms.backend.groups/nodeApi.ts#L20-L32](../../module/cms.backend.groups/nodeApi.ts#L20-L32): `set_usr` und `add_email` prüfen `canManageMembers(grpId)`, `delete` und `save` haben dagegen keine Mitgliedschafts- oder Superuser-Prüfung — jeder mit Panel-Zugriff kann beliebige Gruppen löschen oder `name`/`type` ändern.
- **`cms.backend.event`: Existenz-Orakel über `?id=`** — [cms.backend.event/detail.ts#L11-L16](../../module/cms.backend.event/detail.ts#L11-L16): `get(event)` läuft vor `isReadable()` und liefert für Nicht-Events „Not found.“ (200), für nicht lesbare Events dagegen `AccessError` (403) — verrät Nutzern ohne Leserecht, ob eine beliebige Node-ID ein Event ist.
- **`cms.backend.superuser.security.auth.oauth`: Mutationen ohne `requireStepUp(ctx)`** — [auth.oauth/plugin.ts#L134-L169](../../module/cms.backend.superuser.security.auth.oauth/plugin.ts#L134-L169): Änderungen an Providern (`client_secret`, `auto_create`, `allowed_domains`, `trust_email`, Löschen) und das Entkoppeln von Konten laufen in `render()` nur mit CSRF-Prüfung, ohne `requireStepUp(ctx)` (anders als `api_keys`, `totp`, `webauthn`).
- **`wp.shop_extras`: öffentliches `POST /reviews/:productId` ohne Limit und Produktprüfung** — [wp.shop_extras/plugin.ts#L78-L98](../../wp/wp.shop_extras/plugin.ts#L78-L98): `Access.PUBLIC` schreibt unbegrenzt anonym in `wp_product_review` (analog zu `cms.cont.wp.reviews`) und prüft `productId` nicht gegen `shop_product` (ungültige ID läuft in den FK-Constraint und wirft 500 statt 404).
- **`fin/cms.cont.fin.my.invoices`: `own`-Filter fehlt `direction = 'out'`** — [nodeApi.ts#L10](../../fin/cms.cont.fin.my.invoices/nodeApi.ts#L10): Ein Benutzer, der zugleich Lieferant ist, kann empfangene Lieferantenrechnungen auflisten und deren Anhänge über `vars.pdf` abrufen.
- **`cms.backend.ai`: `nodeApi` prüft kein Schreibrecht (`access >= 2`)** — [nodeApi.ts#L30](../../module/cms.backend.ai/nodeApi.ts#L30): Der Kommentar geht von Schreibrecht aus, `POST /cms/node/:node/api` prüft aber nur `nodeRead` (`>= 1`); Leser der AI-Backend-Seite können Provider/Modelle ändern, API-Keys in `core.keys` überschreiben, `evaluate()` starten und bezahlte Calls über `try` auslösen.
- **`cms.versions`: `copyNode(subPages=true)` kopiert Kindzeilen vor Rechteprüfung** — [CmsVers.ts#L71](../../module/cms.versions/lib/CmsVers.ts#L71): `tableEntriesCopyTo("page", { basis: id }, ...)` überschreibt bzw. löscht Kindzeilen im Ziel-Space, bevor der rekursive `generate(cid)`-Aufruf `page.access() <= 1` prüft.
- **`sandbox`: `decode()` mutiert `JSON.parse`-Objekte mit `__proto__`** — [engine.ts#L24](../../module/sandbox/lib/engine.ts#L24): `for (const k in x) x[k] = fix(x[k])` ruft den `__proto__`-Setter auf Host-Objekten auf, wenn Sandbox-Code einen `"__proto__"`-Key zurückgibt.
- **`messaging.telegram`: Deep-Link-Tokens signieren direkt mit `botToken` ohne Domain-Separation** — [link.ts#L29](../../module/messaging.telegram/lib/link.ts#L29) (anders als `keyed()` in `messaging/lib/track.ts` und `unsubscribe.ts`).
- **`ops/ai.proxy`: Streaming-Fehler leaken rohe `e.message`** — [answers.ts#L121](../../ops/ai.proxy/lib/answers.ts#L121): Wenn ein gestreamter Call nach dem ersten Token abbricht, sendet `.catch()` die unredigierte `e.message` im SSE-Event auch bei gesetztem `caller.user` (umgeht die Redaktion in `plugin.ts#L55`).
- **`wp.webhooks`: `SENSITIVE_KEY` filtert nur exakte Namen & `GET /hooks` liefert Secrets im Klartext** — [plugin.ts#L10](../../wp/wp.webhooks/plugin.ts#L10): Felder wie `pw_reset` oder PII (`email`/`phone`) werden mitgesendet, und `GET /hooks` gibt Webhook-Secrets ungeschwärzt zurück.
- **`extras/cms.cont.jassen`: `api.stream.get` prüft keine Tisch-Teilnahme** — [plugin.ts#L170](../../extras/cms.cont.jassen/plugin.ts#L170): Jeder mit einem erratenen 4-Zeichen-Code kann den Live-Stream (Spielernamen, Punkte, Stapel) abonnieren, ohne am Tisch zu sitzen.
- **`cms.backend.superuser.module`: `createFile()` ohne `requireStepUp(ctx)`** — [detail.ts#L192](../../module/cms.backend.superuser.module/detail.ts#L192): Legt Dateien in Server-Modulverzeichnissen über `render()`-Vars ohne Step-up-Nachweis an, anders als `stores.ts#L20` und `fileEditor.save`.
- **`ai.web`: `crawl`-Endpunkt ohne Obergrenze für `max`** — [ai.web/plugin.ts#L58](../../module/ai.web/plugin.ts#L58) & [mod.ts#L96](../../module/ai.web/mod.ts#L96): `POST crawl` (`Access.USER`) akzeptiert beliebige `max`-Werte (100 ist nur Default, nicht wie in M1 angenommen ein Deckel), sodass jeder eingeloggte User einen unbegrenzten Hintergrund-Crawl starten kann.
- **`cms.cont.form.entries`: `show_fields` fällt bei 0 Treffern auf alle Felder zurück** — [form.entries/plugin.ts#L88-L89](../../module/cms.cont.form.entries/plugin.ts#L88-L89): Wenn keiner der konfigurierten Feldnamen in `all` existiert (z. B. nach Tippfehler oder Umbenennung), ist `only.length === 0` und `shown` gibt alle Felder inklusive privater Daten öffentlich aus.
- **`oauth_server`: unauthentifiziertes `POST /register` ohne Rate-Limit und Cleanup** — [oauth_server/mod.ts#L127-L143](../../module/oauth_server/mod.ts#L127-L143): Bei aktivem `dynamicRegistration` (Default) kann jeder anonyme Client die Tabelle `oauth_client` ohne Begrenzung oder Bereinigung ungenutzter Clients fluten.
- **`auth.webauthn`: `confirm.verify` meldet fehlgeschlagene Assertions nicht als `suspicious`** — [auth.webauthn/plugin.ts#L303-L304](../../module/auth.webauthn/plugin.ts#L303-L304): Anders als `login.verify.post` (Zeile 253) feuert ein Fehlschlag von `verifyAssertion()` kein `suspicious`-Event, sodass fehlgeschlagene Step-up-/2FA-Versuche nicht von `security` erfasst werden.
- **`cms.cont.wp.register`: öffentliche Registrierung ohne Rate-Limit & mit Konto-Enumeration** — [wp.register/plugin.ts#L26-L42](../../wp/cms.cont.wp.register/plugin.ts#L26-L42): Prüft nur ein Honeypot-Feld ohne Rate-Limit oder `suspicious`-Event und meldet mit „An account with this username or email already exists.“ explizit bestehende Benutzernamen und E-Mail-Adressen.

- **`cms.backend.superuser.module.git`: Code-/Restart-Aktionen ohne `requireStepUp(ctx)`** — [plugin.ts#L77-L120](../../module/cms.backend.superuser.module.git/plugin.ts#L77-L120): `act()` führt `update`, `switch`, `pull`, `reset` und `restart` ohne Step-up-Nachweis aus, anders als `cms.backend.superuser.module/stores.ts`.
- **`cms.backend.superuser.module.own`: Modul-Erstellung/-Installation ohne `requireStepUp(ctx)` & Superuser-Check** — [plugin.ts#L65-L96](../../module/cms.backend.superuser.module.own/plugin.ts#L65-L96): `api()`/`create()` schreibt Dateien in den Store und installiert Server-Code per `ownStore(app).install(modName)` ohne Step-up-Nachweis und ohne Superuser-Prüfung (anders als `cms.backend.superuser.module/stores.ts`).
- **`cms.cont.iframe`: zu breite Protokoll-Prüfung mit `startsWith("http")`** — [plugin.ts#L28-L31](../../module/cms.cont.iframe/plugin.ts#L28-L31): `!url?.protocol.startsWith("http")` lässt Nicht-HTTP(S)-Schemas wie `httpx:` durch und trägt deren `origin` (`"null"`) in `csp["frame-src"]` ein (statt `url?.protocol !== "http:" && url?.protocol !== "https:"`).
- **`cms.video_editor`: Upload wird vor Origin- und Rechteprüfung geparst** — [plugin.ts#L105-L115](../../module/cms.video_editor/plugin.ts#L105-L115): `POST /cms.video_editor?...` liest `await ctx.req.files.editedVideo` vor `isTrustedOrigin(ctx.req)`, `fileId`-Prüfung und `isWritable(ctx, fileId)`, sodass unauthentifizierte/Cross-Origin-Requests Multipart-Buffering erzwingen können.

- **`cms.backend.superuser.security.oauth_server`: Mutationen ohne `requireStepUp(ctx)`** — [nodeApi.ts#L11-L27](../../module/cms.backend.superuser.security.oauth_server/nodeApi.ts#L11-L27): `save` (Anlegen/Ändern von Clients und `redirectUris`), `delete` und `revoke` laufen ohne Step-up-Nachweis (anders als `api_keys`, `totp`, `webauthn`); eine manipulierte `redirectUri` lenkt OAuth-Codes/-Tokens um.
- **`ops/cms.backend.reporting_server`: offenes `POST /reporting` ohne Rate-Limit** — [plugin.ts#L18-L35](../../ops/cms.backend.reporting_server/plugin.ts#L18-L35), [intake.ts#L28-L62](../../ops/cms.backend.reporting_server/lib/intake.ts#L28-L62): Mit Default `open: true` nimmt `/reporting` beliebige unauthentifizierte Requests an und legt pro Aufruf eine neue `reporting_instance`-Zeile sowie bis zu 500 `reporting_error`-Zeilen ohne Begrenzung an.
