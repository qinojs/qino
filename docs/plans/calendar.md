# Plan: Gemeinsame Kalenderfunktionalität

> Diskussionsgrundlage, kein Implementierungsauftrag. Die festgehaltenen Anforderungen stammen aus
> dem Gespräch; Modulnamen, API-Beispiele und Umsetzungsschritte sind Vorschläge und bleiben zu prüfen.

## Ziel und festgehaltene Richtung

Qino soll zeitbezogene Daten aus beliebigen Quellen einheitlich abfragen, verarbeiten, darstellen
und als iCalendar ausgeben können. Eine zentrale Kalenderansicht führt Veranstaltungen,
Vermietungen, private Einträge, Todos mit Zeitangaben und weitere Quellen zusammen.

- Die Quellen speichern ihre Daten selbst und behalten ihre Fachlogik.
- Eine gemeinsame Abstraktionsschicht enthält geteilte Kalenderfunktionalität: insbesondere
  Zeitbereichsabfragen, Generierung konkreter Termine, Zeitberechnungen und iCalendar-Ausgabe.
- Die Funktionalität steht unabhängig vom Backend und vom CMS zur Verfügung.
- Für die erste Oberfläche verwenden und erweitern wir `u2-calendar` und `u2-calendar-item`.
- Einträge lassen sich bearbeiten oder verlinken zumindest zum zuständigen Editor.
- Temporal dient als Grundlage für Datum, Uhrzeit, Zeitzonen und Kalenderberechnungen.
- Zuerst wird die gemeinsame Abstraktion entworfen. Ein konkretes Veranstaltungsmodul ist ein
  anschliessender Verbraucher; `event2` liefert Anforderungen und Referenzfälle.

## Zeitangaben und Wiederholungen

Zeitangabe und Wiederholung sind unabhängig: Auch ein ganztägiger Termin kann sich wiederholen.

| Zeitangabe | Beispiel |
| --- | --- |
| Zeitpunkt | Erinnerung am Dienstag um 12 Uhr |
| Zeitraum mit Uhrzeit | Montag 9–11 Uhr |
| Einzelner Kalendertag | Geburtstag oder Rechnungsfälligkeit |
| Mehrere ganze Kalendertage | Ferien vom 10. bis einschliesslich 15. Juli |
| Beginn mit offenem Ende | Veranstaltung ab 19 Uhr, Ende unbekannt |

Ein Zeitpunkt und ein Beginn ohne bekanntes Ende müssen unterscheidbar bleiben. Eine Fälligkeit
reserviert nicht automatisch Zeit. Ein Todo kann eine Frist, geplante Arbeitszeit oder beides haben.

Die Schicht soll folgende Terminmengen abbilden können:

- Einen festen Termin oder mehrere frei gewählte Termine für dieselbe Sache.
- Wiederholungsregeln, etwa jeden Montag 9–11 Uhr.
- Gültigkeitsbeginn, optionales Ende oder eine begrenzte Anzahl von Wiederholungen.
- Ausgelassene Einzeltermine und zusätzliche Termine.
- Abweichende Einzeltermine, etwa diesen Montag einmalig 10–12 Uhr.
- Stabile Identität eines Einzeltermins auch nach dessen Verschiebung.

Für Wiederholungen eine bestehende Standardsyntax prüfen, insbesondere iCalendar-RRULE samt
Ergänzungen und Ausnahmen. Kein eigenes Formelvokabular erfinden. Konkrete Termine werden nur für
den angefragten Zeitraum erzeugt; unbegrenzte Serien dürfen keine unbegrenzte Arbeit verursachen.

### Zeitzonen und Endgrenzen

- Ein reines Datum bleibt ein Datum; es wird nicht als Mitternacht in UTC behandelt.
- Lokale Uhrzeit, Zeitzone und eindeutiger Zeitpunkt werden bewusst unterschieden.
- Wiederholungen wie 9 Uhr in Zürich behalten ihre lokale Uhrzeit bei einer Zeitumstellung.
- Kalendertage und verstrichene Stunden sind unterschiedliche Grössen.
- Für Zeiträume ist das Ende exklusiv: Ein Termin bis 11 Uhr überschneidet sich nicht mit einem
  Termin ab 11 Uhr. Die Oberfläche darf ganze Tage als „bis einschliesslich Freitag“ darstellen.
- Der Umgang mit nicht existierenden oder doppelt vorkommenden Uhrzeiten bei der Zeitumstellung
  muss vor der Implementierung festgelegt werden.

### Hotelbuchungen

Check-in am 10. Juli um 15 Uhr und Check-out am 11. Juli um 9 Uhr bilden einen Zeitraum über
Mitternacht in der Zeitzone des Hotels. Eine Buchung von Montag 15 Uhr bis Donnerstag 9 Uhr ist ein
durchgehender Zeitraum; das Zimmer bleibt auch tagsüber belegt.

„Am nächsten Tag um 9 Uhr“ wird kalenderbasiert berechnet, auch bei einer Zeitumstellung.
Check-in-/Check-out-Regeln, Abrechnung pro Nacht, Kapazitäten und Reinigungspuffer bleiben bei der
Buchungsquelle. Die gemeinsame Schicht verarbeitet die daraus entstehenden Zeiträume.

## Verantwortung der gemeinsamen Schicht

- Quellen finden und deren Beiträge für einen angefragten Zeitraum zusammenführen.
- Zeitbereichssemantik vereinheitlichen: auch Einträge berücksichtigen, die vor dem Bereich
  beginnen und in ihn hineinreichen; Zeitpunkte und reine Datumswerte passend behandeln.
- Gemeinsame Helfer für Überschneidungen, Wiederholungen und Kalenderberechnungen bereitstellen.
- Datum, Uhrzeit und Zeiträume lokalisiert formatieren.
- Einträge beziehungsweise Serien als iCalendar ausgeben.
- Die für Ansichten und Export nötigen gemeinsamen Angaben transportieren: Identität, Titel,
  Zeitangabe, gegebenenfalls Beschreibung, Ort, Links und Darstellungsangaben.
- Darstellung und Bearbeitungsfähigkeit eines Eintrags an die Verbraucher weitergeben.

Quellen bestimmen Leserechte, fachliche Bedeutung und erlaubte Änderungen. Private Daten müssen
auch bei Exporten geschützt bleiben. Eine gemeinsame Sicht darf keine zusätzlichen Rechte schaffen.
Eine Frist, eine Veranstaltung und eine Buchung behalten ihre unterschiedliche Bedeutung.

## API-Entwurf

Vorgeschlagener Modulname: **`calendar`**, importierbar als `@qino/qino/calendar`.
Die Beispiele beschreiben die gewünschte Benutzung, noch keinen verbindlichen Vertrag.

```ts
import { entries, occurrences, overlaps, format, ical } from "@qino/qino/calendar";

const items = await entries(ctx, {
  start: "2027-07-01",
  end: "2027-08-01",
  timeZone: "Europe/Zurich",
  sources: ["events", "rentals"],
});

const output = ical(items);
```

- `entries`: erlaubte Einträge aus den ausgewählten Quellen abfragen und zusammenführen.
- `occurrences`: konkrete Termine einer Terminmenge im angefragten Bereich erzeugen.
- `overlaps`: gemeinsame Überschneidungsprüfung.
- `format`: lokalisierte Darstellung von Zeitangaben.
- `ical`: iCalendar-Ausgabe aus Einträgen beziehungsweise Serien.

Die Quellen sollen die Helfer auch einzeln verwenden können. Ohne explizite Quellenauswahl wäre
eine Abfrage aller für den Aufruf verfügbaren Quellen denkbar.

Ein konkreter Eintrag könnte etwa so aussehen:

```ts
{
  source: "rentals",
  id: "123",
  title: "Room 4",
  start: "2027-07-10T15:00:00+02:00[Europe/Zurich]",
  end: "2027-07-13T09:00:00+02:00[Europe/Zurich]",
  url: "/…",
  editUrl: "/…",
}
```

Die Darstellung von Temporal-Werten, reinen Datumswerten, offenen Enden, Serien und abweichenden
Einzelterminen ist noch offen. Insbesondere ist ein aufgelöstes Zeitfenster allein keine vollständige
Serienbeschreibung für den Export.

Als Beteiligung eines Plugins ist folgender Export denkbar:

```ts
export const calendar = {
  async query(ctx, range) {
    // Return this source's readable entries within the requested range.
  },
};
```

Vorbild für die Modulbeteiligung ist
[`backendRowWidget`](../../module/cms.backend/lib/dashboard.ts#L39). Der Kalender benötigt eine Abfrage
pro Zeitraum und Quelle. Namen, Kontextübergabe, Quellenauswahl und Rückgabeform sind noch zu prüfen.

## iCalendar und Bearbeitung

iCalendar gehört zentral in die Schicht: stabile UIDs, Datumstypen, Zeitzonen, exklusive Endgrenzen,
Text-Escaping, Zeilenfaltung und erforderliche Metadaten sollen überall gleich behandelt werden.
Referenz: [RFC 5545](https://www.rfc-editor.org/rfc/rfc5545.html).

Zu entscheiden ist, wann Serien als Serien und wann als einzelne Termine exportiert werden.
Auch die passende Ausgabe von Todos und Fälligkeiten muss geklärt werden. Ein abonnierbarer Feed
braucht einen eigenen, bewusst festgelegten Zugriffsweg; ein Kalenderdownload ist keine
Synchronisation oder Einladung.

Für Bearbeitung reicht zunächst ein Link zum zuständigen Editor. Verschieben, Verlängern,
Erstellen oder Löschen kann eine Quelle später gezielt anbieten. Jede Änderung läuft durch ihre
Fachlogik, etwa Verfügbarkeits- und Preisprüfung bei einer Buchung. Bei mehreren Terminen muss
eindeutig sein, ob eine Aktion einen Einzeltermin oder die ganze Sache betrifft.

## Anforderungen aus PHP-event2

- Mehrere eigenständige Terminblöcke, Uhrzeiten und Ganztagseinträge:
  [Schema](../../../../v9/m/event2/dbscheme.xml#L17).
- Beschreibung, Ort, Kategorien und Tags; daneben fachliche Angaben wie Teilnehmer und Preis:
  [Schema](../../../../v9/m/event2/dbscheme.xml#L2).
- Lokalisierte Darstellung einzelner Zeiträume und Zusammenfassung mehrerer Termine:
  [functions.php](../../../../v9/qg/event2/functions.php#L158).
- iCalendar-Ausgabe und Export ausgewählter Kategorien:
  [qg.php](../../../../v9/m/event2/qg.php#L75).
- Öffnen, Erstellen, Verschieben, Verlängern und Kopieren aus der Kalenderansicht:
  [main.js](../../../../v9/m/cms.cont.event2.fullcalendar4/pub/main.js#L43).

Diese Fälle sind Anforderungen und Referenzen; die PHP-Struktur bestimmt nicht die neue Abstraktion.

## Weitere Quellen

| Quelle | Mögliche Beiträge |
| --- | --- |
| Veranstaltungen | Einzeltermine, Terminblöcke, Anmeldeschluss |
| Vermietungen und Buchungen | Belegungen von Zimmern, Räumen, Geräten oder Fahrzeugen |
| Persönlicher Kalender | Private Termine, Erinnerungen, Geburtstage |
| Todos und Projekte | Fristen, Arbeitszeiten, Meilensteine |
| Verfügbarkeit | Sprechstunden, Öffnungszeiten, Schichten, Ferien, Abwesenheiten |
| Rechnungen | Fälligkeiten |
| Abonnemente und Verträge | Verlängerungen, Periodenbeginn, Kündigungsfristen |
| Domains | Ablaufdatum |
| Betrieb und Redaktion | Wartungen, Lieferungen, Abholungen, Veröffentlichungen |

Bereits vorhandene Anknüpfungspunkte:
[Vermietungen](../../shop/cms.shop.rent/mod.ts#L40),
[Abonnemente](../../fin/fin.subscription/mod.ts#L179),
[Rechnungsfälligkeit](../../fin/fin.invoice/dbschema.json#L52),
[Domainablauf](../../fin/fin.hosting/dbschema.json#L39),
[Temporal im Cron-Modul](../../module/cron/calendar.ts#L29).

Welche Quellen tatsächlich angeschlossen werden, ist eine eigene Entscheidung. Technische
Zeitstempel sollen nicht allein wegen ihres Vorhandenseins automatisch im Kalender erscheinen.

## Erkenntnisse aus den ersten drei Quellen

Ein gemeinsamer Kernbaustein ist die bereichsbegrenzte Erzeugung konkreter Termine aus einer
Wiederholungsbeschreibung. Veranstaltungen brauchen lokale Uhrzeit und Zeitzone, eine Serie,
zusätzliche beziehungsweise ausgelassene Termine und stabile Identität verschobener Einzeltermine.
Als Grundlage sind RRULE, RDATE, EXDATE und RECURRENCE-ID aus
[RFC 5545](https://www.rfc-editor.org/rfc/rfc5545.html#section-3.3.10) zu prüfen. Das ist Zeitlogik;
ein iCalendar-Export muss dafür noch nicht implementiert werden.

Dabei nicht die monatliche Abo-Berechnung unverändert verallgemeinern: Sie begrenzt den 31. Januar
im Februar auf den letzten Monatstag. RRULE überspringt ungültige Daten. Die Abo-Fachregel bleibt
bei der Quelle; ein gemeinsamer Generator darf sie nicht stillschweigend ändern. Dasselbe gilt
für Hotelregeln: lokale Check-in-/Check-out-Zeiten sind keine feste Anzahl verstrichener Stunden.

Die bestehende Rückgabe verlangt immer einen nicht leeren Zeitraum. Damit lassen sich Fälligkeiten
mit genauer Uhrzeit noch nicht sauber ausdrücken. Vor einer Todo- oder Rechnungsquelle ist die
Unterscheidung Zeitpunkt, Kalendertag und Zeitraum zu entscheiden; keine künstlichen Minuten
hinzufügen, nur damit ein Eintrag in die Monatsansicht passt.

Wiederholungen samt Zeitzonen und zusätzlichen/ausgelassenen Terminen sind inzwischen umgesetzt.
Als nächste Kernfragen bleiben verschobene Einzeltermine mit stabiler Identität und
Zeitpunkte/Fälligkeiten. Quellenrechte, Speicherung, Abrechnungsregeln und Bearbeitung verbleiben
in den Quellen. Farben sind optionale Quellen-Metadaten; ihre Auflösung gehört ins UI.

## Bereits umgesetzt (Kurzstand)

- [`calendar`](../../module/calendar/mod.ts): `entries()`, `sources()`, `overlaps()`, `occurrences()` (RRULE/RDATE/EXDATE mit `rrule-temporal`), `ics()` (RFC 5545 VEVENT), Zeitpunkte (`start === end` / offenes Ende), Temporal-Zeitzonen/Ganztag/Hotelbuchung.
- Quellen & UI: `cms.event` (`cms_event` + `cms_event_date` mit BIGINT-Epochensekunden, `all_day`), `cms.cont.event`, `cms.backend.event`, `cms.backend.calendar` (`u2-calendar` + Dashboard), `cms.cont.booking`, `cms.shop.rent`, `fin.subscription`, `task`.

## Offen

- **`format`-Helfer in `calendar`:** lokalisierte Darstellung von Datum, Uhrzeit und Zeiträumen zentral bereitstellen (bisher inline in `cms.backend.calendar/pub/dashboard.js`).
- **Verschobene Einzeltermine (`RECURRENCE-ID`):** abweichende Einzeltermine mit stabiler Identität.
- **iCalendar-Erweiterungen:** Serien-Export (RRULE vs. aufgelöste Einzeltermine), `VTODO`/Fälligkeiten, abonnierbare Feeds (eigener Zugriffsweg).
- **Bearbeitungsaktionen direkt im Kalender:** Verschieben, Verlängern, Erstellen, Löschen durch die Fachlogik der jeweiligen Quelle (bisher nur Edit-Links).
- **Wiederholungs-Generator für CMS-Events:** übergeordnete Abstraktion, die Wiederholungsregeln auswertet und konkrete Nodes/Terminblöcke erzeugt.
- **Weitere optionale Quellen:** `fin.invoice` (Fälligkeiten), `fin.hosting` (Domainablauf), persönlicher Kalender, Verfügbarkeiten/Schichten.
