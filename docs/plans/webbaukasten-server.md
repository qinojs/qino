# Plan: Webbaukasten-Server (Qino als gehosteter Baukasten)

> **Denkstand, kein Beschluss** — prüfen, nicht befolgen. Ziel: Wer will, legt sich auf einer
> Anmeldeseite eine Website an, bearbeitet sie selbst, zahlt ein Abo, hängt eine eigene Domain an und
> bekommt Support. Möglichst ohne Handarbeit von uns.

## Entscheide von Tobias (29.12.2026)

- **Sideproject:** Es reicht, wenn es die eigenen Kosten deckt. Qualität und Nutzen gehen vor Einnahmen.
- **Gestaltung zuerst:** Die erzeugten Sites wirken noch nicht professionell genug. Mit guten Prompts sollen schöne,
  eigenständige Sites entstehen, nicht Varianten desselben Gerüsts.
- **Richtung:** Die sechs Entwürfe von Codex (Schreinerei, Physiopraxis, Weinbar, Krippe, Treuhand, Musikerin) zeigen,
  wohin es gehen soll. Anspruchsvoll, aber das ist das Ziel.
- **Vorgehen:** Entwurf als Bild, dann prüfen, wie nahe `cms.layout.studio.1` herankommt, dann die Lücken schliessen.
- **KI wird schnell besser:** Bau- und Supportaufwand nicht mit alten Massstäben rechnen, aktuelle Berichte suchen und
  dem Modell mitgeben.

## Was schon da ist

| Baustein | Wo | Trägt |
|---|---|---|
| Projekte anlegen/starten/stoppen/löschen, Vorlagen, Ports, Caddy-Sites, Vorschau-Subdomain | [cms.backend.hosting](../../ops/cms.backend.hosting/README.md), Root-Helfer [helper.ts](../../ops/cms.backend.hosting/host/helper.ts#L377) | Instanz pro Kunde (eigener User, systemd-Unit, Limits) |
| Vorlage Bun | [qino-bun](../../ops/cms.backend.hosting/host/templates/qino-bun/install.sh) | neue Site in einem Schritt |
| Startsites, einmal angewendet | `starter.cms/.account/.shop/.fin/.ai` | Grundinhalt, „Erste Schritte“-Checkliste |
| Viele Apps in einem Prozess | [demo/lab.ts](../../../demo/lab.ts) | Beweis, dass Mandanten in einer Laufzeit gehen |
| Nächtlicher Reset/Neuaufbau | [demo/scripts/reset.sh](../../../demo/scripts/reset.sh) | Muster für Vorlagen-Builds |
| Abos, Pläne, Rechnungen, Mahnungen | [fin.subscription](../../fin/fin.subscription/README.md), fin.invoice(.reminder) | Abrechnung |
| Zahlung | [fin.payment.stripe](../../fin/fin.payment.stripe/README.md), qrbill, paypal … | Kunde zahlt Rechnung |
| Domains der Kunden, Abo je Domain | [fin.hosting](../../fin/fin.hosting/README.md), Registrar-Sync infomaniak (nur lesend) | Domain ↔ Kunde ↔ Abo |
| DNS/RDAP/Mail-Prüfung | [cms.backend.domain_monitor/lib](../../ops/cms.backend.domain_monitor/lib/dns.ts) | Domain korrekt eingerichtet? |
| Kundenbereich | `cms.cont.fin.my.invoices/subscriptions/domains/credit` | Selbstbedienung Rechnungen |
| Fehler-Rückmeldung der Instanzen | [reporting](../../ops/reporting/README.md) → cms.backend.reporting_server | Überwachung über alle Sites |
| Login über zentrale Stelle | oauth_server, auth.oauth | ein Konto für Verwaltung und eigene Site |
| Editor | Inline-Editing, Versionen, Filebrowser + Pexels, Bildeditor, identity (Farben/Logo), SEO, Formulare | Bearbeiten durch Laien (teilweise) |

Fazit: Die **Bausteine** sind weitgehend da. Es fehlt der **Klebstoff**: ein Selbstbedienungs-Ablauf,
der sie ohne Admin verbindet, plus ein paar echte Lücken (wiederkehrende Zahlung, Domain-TLS
automatisch, Backups, Rolle „Besitzer“, Support).

## Zuerst zu entscheiden

### E1. Isolationsmodell

- **A: Prozess pro Site** (heute, cms.backend.hosting). Sicher, einfach, Kunde darf sogar Code.
  Kostet pro Site einen Bun-Prozess (RAM messen; Unit erlaubt heute 1 GB). Updates n-mal.
- **B: Viele Apps in einem Prozess** (wie lab.ts). Sehr billig pro Site, ein Update für alle. Dafür
  darf der Kunde **keinen Code** ausführen (cms.cont.ts, Modulinstallation, DB-Query, Dateieditor),
  und ein Fehler/Leck trifft alle Mandanten des Prozesses.

**Vorschlag:** beide als Tarifstufen. Gratis/Basic = B (Shared-Prozess, kein Code), Pro = A (eigener
Prozess, eigener Code). Für den Start reicht A — es existiert.

### E2. Rolle „Besitzer“ statt superuser

Heute hat die Site einen `su`. Ein Baukasten-Kunde darf nicht alles: keine Module installieren,
kein `cms.backend.superuser.*`, kein Code. Nötig ist ein Besitzer, der inhaltlich alles darf,
technisch aber nur, was sein Tarif freigibt. Das Zugriffsmodell (0–3, node- + Modul-Achse in
cms.accessRules) sollte das tragen — **prüfen, bevor etwas Neues entsteht**. Module begrenzen sich
inzwischen selbst (`cms.node.access`): Backend-Module und `cms.cont.ts` fügt nur der Superuser ein,
`cms.cont.html` dagegen jeder Redaktor. Unser Support behält den
superuser (siehe J).

### E3. Wo lebt die Verwaltung?

Eine Qino-App „Verwaltungsinstanz“ (managing instance, wie in cms.backend.hosting benannt) mit
account, fin, fin.hosting, fin.subscription, stripe, oauth_server. Dazu **ein neues Modul** für den
Selbstbedienungs-Ablauf (Arbeitsname `hosting.signup` / `cms.cont.hosting.my.sites` — Name offen,
neue Module brauchen OK).

## Lücken, nach Ablauf geordnet

### A. Anmeldung → laufende Site (Kern, ~alles automatisch)

1. Anmeldeseite: Name der Site, E-Mail, Vorlage wählen. Konto via starter.account, E-Mail-Bestätigung
   (ticket) vor dem Anlegen — Missbrauchsbremse.
2. Anlegen ohne Admin: der Helfer-Verb `create` verlangt heute Step-up durch einen Admin.
   Nötig: ein Weg, auf dem die Verwaltungsinstanz selbst anlegt (eigener, eng begrenzter Aufruf,
   Ratenlimit, Kontingent pro Konto). Sicherheitsfrage → mit dir klären.
3. Adresse sofort: `<site>.<baukasten-domain>` über die vorhandene Vorschau-Wildcard
   (`HOSTING_PREVIEW`). Heute ist die Vorschau `noindex` — für Gratis-Sites ggf. gewollt.
4. Vorlage anwenden (starter + Layout + Beispielinhalt), Besitzer = das Konto, Login per SSO aus der
   Verwaltung (oauth_server → auth.oauth), kein Passwort im Log.
5. „Erste Schritte“-Checkliste existiert; ergänzen um „Domain verbinden“, „Tarif wählen“.

### B. Vorlagen

- Heute ein Starter pro Zweck, einmal angewendet. Für einen Baukasten braucht es eine **Galerie**:
  mehrere Designs (Layouts standard.1/2, houdini, claude1, deck …) × Branchen-Inhalte, mit Vorschau.
- Eine Vorlage sollte selbst eine Site sein, die wir im Editor pflegen und die per Export/Klon kopiert
  wird (statt Code pro Vorlage). Klon einer Site-DB = Werkzeug, das fehlt.
- Später: KI-Erstellung („Beschreibe dein Geschäft“) über ai.agent mit den node-Tools — die Schichten
  sind da (ai → ai.tools → ai.session).

### C. Editor für Laien

Vorhanden ist viel, aber für Entwickler-Kunden gebaut. Nötig ist ein Usability-Test mit Laien, dann
gezielt: Abschnitte/Blöcke einfügen per Auswahl mit Vorschaubildern, Mobilansicht, verständliche
Begriffe, Rückgängig (Versionen sind da). **Keine Funktionen auf Verdacht** — erst testen.

### D. Eigene Domain

1. Kunde trägt Domain ein → Anleitung mit genau den DNS-Einträgen → Prüfung über domain_monitor/dns.ts
   → Domain in fin.hosting dem Kunden und der Site zuordnen → `core.url` der Site setzen.
2. TLS automatisch: Caddy **on-demand TLS** mit `ask`-Endpunkt in der Verwaltungsinstanz („gehört
   diese Domain einer aktiven Site?“). Dann kein Caddy-Reload pro Domain; heute schreibt der Helfer
   pro Projekt eine feste Site-Datei. Alternative: Helfer-Verb „Domain hinzufügen“.
3. Domain **kaufen** über uns: Registrar-API mit Schreibrechten (infomaniak liest heute nur). Später;
   zuerst nur „eigene Domain mitbringen“.

### E. Abrechnung und Lebenszyklus

- Pläne in fin.subscription (z.B. Gratis / Basic / Pro, monatlich/jährlich). `bill()` macht Rechnungen.
- **Lücke: wiederkehrende Zahlung.** Stripe ist heute Checkout pro Rechnung; der Kunde müsste jede
  Rechnung selbst zahlen. Nötig: Zahlungsmittel speichern und Folgerechnungen automatisch belasten
  (Stripe `setup_future_usage`/off-session) — oder Stripe-Subscriptions, was aber die Abrechnung aus
  fin herausnähme. Vorschlag: gespeichertes Zahlungsmittel, Rechnung bleibt in fin.
- Tarifwechsel (Upgrade sofort, Downgrade zum Periodenende), Testphase.
- Zahlungsverzug: Mahnung (vorhanden) → Site gesperrt (Hinweisseite statt Stop) → nach Frist
  archiviert (Helfer `delete` archiviert schon) → endgültig gelöscht. Fehlt: diese Kette als Ablauf.
- MWST/Buchhaltung über fin.accounting.ch — vorhanden.

### F. Tarif-Grenzen

Speicher (Helfer misst `disk` schon, setzt aber nichts durch), Mail-Kontingent, KI-Kontingent
(ai.stats), freigegebene Module pro Tarif (hängt an E2), Anzahl Sites pro Konto. Durchsetzen ohne
den Request-Pfad zu verteuern: Prüfung beim Upload/Versand, nicht pro Request.

### G. Mail

- Versand: zentraler Transport für alle Sites (messaging.email), Absender `noreply@<baukasten>` oder
  die eigene Domain nach SPF/DKIM-Prüfung (domain_monitor/mail.ts). Ratenlimit gegen Spam.
- Postfächer **nicht** selbst anbieten — Partner verlinken.

### H. Betrieb

- **Updates:** die Vorlage klont Qino pro Site → n Kopien, n Updates. Besser: ein gemeinsamer Checkout
  pro Version, Sites zeigen darauf; Rolling Update mit Health-Check (cms.backend.system.health) und
  Rückfall auf die alte Version.
- **Backups pro Site:** serverseitige nächtliche Backups (SQLite `.backup` + restic/rclone) und Admin-Restore stehen in `qino/ops/cms.backend.hosting.backup`; offen bleibt die Wiederherstellung im Kundenbereich („Stand von gestern“).
- **Überwachung:** reporting/reporting_server sind da; ergänzen um „Site antwortet nicht“ mit Alarm.
- **Mehrere Server:** Helfer läuft pro Server, Verwaltung wählt den Server beim Anlegen. Erst wenn s4
  voll ist.

### I. Sicherheit und Missbrauch — KI entdeckt und behebt

Baukästen ziehen Phishing, Spam, Fake-Shops und illegale Inhalte an. Ziel: kein Mensch im Normalfall,
nur bei Einsprachen.

**Bremsen vor dem Anlegen:** E-Mail-Bestätigung, Ratenlimit, Gratis-Sites nur auf Subdomain mit
`noindex`, kein Kunden-Code im Shared-Tarif (E1/E2), Upload-Typen begrenzen. Impressum/Datenschutz
(cms.cont.imprint/privacy) in jede Vorlage.

**Entdecken** — ein ai.agent prüft im Hintergrund, nie im Request-Pfad:
- bei jeder Veröffentlichung nur die Änderung (Versionen liefern den Unterschied), nicht die ganze Site;
  ein günstiges Modell vorab, ein starkes nur bei Verdacht;
- Signale ohne KI zuerst: Formulare mit Passwort-/Kartenfeldern, fremde Markennamen und Logos,
  Links auf bekannte Schadseiten (externe Sperrlisten), plötzlich viel Mailversand, `suspicious`-Events,
  Zahlungsausfall/Chargeback direkt nach Anmeldung;
- Meldungen von aussen (Meldeknopf auf jeder Site, abuse@-Mail) landen beim selben Agenten.

**Beheben** — abgestuft, jede Massnahme **umkehrbar** und protokolliert:
1. gering: Seite `noindex`, Hinweis an den Besitzer mit Begründung;
2. mittel: betroffene Seite oder Formular offline, Mailversand gestoppt;
3. hoch (Phishing, Malware): ganze Site gesperrt, Hinweisseite statt Inhalt, Besitzer informiert.

Die KI **löscht nie** — Löschen bleibt dem Lebenszyklus (E). Besitzer kann Einsprache erheben; erst
dort, und bei einer Stichprobe der Entscheide, sieht ein Mensch hin. Bei EU-Kunden verlangt der DSA
genau das: Begründung an den Betroffenen und ein Beschwerdeweg.

Offen: Kosten pro Prüfung messen; welche Sperrlisten (Herkunft, Lizenz) — vor Einbindung fragen.

### J. Support

- **Hilfe-Center**: Doku-Seiten für Laien (gibt es nicht; die READMEs sind für Entwickler).
- **KI-Hilfe im Editor**: cms.frontend.ai.chat bzw. ein ai.agent mit Hilfe-Center als Wissen und
  Lesezugriff auf die Site des Kunden. Erste Linie, entlastet am meisten.
- **Anfragen**: ein Helpdesk fehlt (Mail rein → Fall → Antwort). Achtung Name: das Modul `ticket` ist
  ein Einmal-Handle, kein Support-Ticket. Vorschlag: anfangs externes Tool oder Mail, kein eigenes Modul.
- **Support-Zugang** in die Kunden-Site: zeitlich begrenzt, vom Kunden freigegeben, protokolliert.

### K. Recht (CH/EU)

AGB, Auftragsverarbeitungsvertrag (nDSG/DSGVO, wir verarbeiten Besucherdaten der Kunden),
Datenstandort, Kündigung mit **Datenexport** (DB + Dateien als Archiv) — auch technisch eine Lücke.

### L. Eigene Website des Baukastens

Startseite, Preise, Vorlagen-Galerie, Anmeldung, Hilfe-Center, Login → Kundenbereich
(Sites, Domains, Abo, Rechnungen, Backups, Support). Läuft auf der Verwaltungsinstanz.

## Phasen

1. **MVP auf s4, Prozess pro Site** — A (Anmeldung, Anlegen ohne Admin, Subdomain, SSO), eine Handvoll
   Vorlagen, D1+D2 (eigene Domain + on-demand TLS), E mit Stripe pro Rechnung, Backups (H), L minimal.
   Ein Tarif. Missbrauch: Bremsen + Meldeknopf + Signale ohne KI, Sperren noch von Hand.
   Handarbeit erlaubt bei Support und Löschen.
2. **Automatisieren** — KI-Missbrauchsprüfung mit abgestuften Massnahmen (I),
   wiederkehrende Zahlung, Lebenszyklus Sperren/Löschen, Tarif-Grenzen,
   gemeinsamer Checkout + Rolling Updates, Datenexport, Hilfe-Center + KI-Hilfe.
3. **Skalieren** — Shared-Prozess-Tarif (E1-B mit E2), mehrere Server, KI-Site-Erstellung,
   Domainkauf über Registrar-API, Editor-Verbesserungen aus Tests.

## Offene Fragen an dich

1. E1: Starten wir mit Prozess pro Site, Shared-Prozess erst in Phase 3?
2. E2: Darf ein neues Rollen-/Tarif-Konzept („Besitzer“) entstehen, oder soll es nur mit
   cms.accessRules gebaut werden?
3. Selbstständiges Anlegen durch die Verwaltungsinstanz ohne Step-up: welcher Schutz reicht dir?
4. Name und Ort des neuen Selbstbedienungs-Moduls (Store `ops/`?).
5. Wiederkehrende Zahlung: gespeichertes Stripe-Zahlungsmittel mit Rechnung in fin — einverstanden?
6. Zielgruppe: Laien (Wix-Konkurrenz, Editor-Aufwand gross) oder KMU mit Betreuung durch schwups
   (Editor wie heute, Support persönlich)? Das ändert Gewicht von B, C und J stark.
