# Erweiterbare Tabellen: Formulare aus dem Schema

Entwurf, keine Entscheidung. Anlass: die Event-Migration (polarity, lascaux, 15.11.2026).

## Problem

Im PHP-CMS konnte eine Site eine Tabelle eines Moduls um eigene Spalten erweitern (`cd_name`,
`cd_price` an `event2_dates`, `cd_has_tour` an `event2`), und sie tauchten im Backend auf. In
qino kennt jedes Formular seine Felder fest im Code: die Event-Angaben, die Termin-Spalten, die
Shop-Produkte. Eine Spalte, die eine Site ergänzt, sieht niemand. Heute gibt es dafür drei Wege
nebeneinander:

- feste Feldlisten (`cms.cont.event` Widget, `cms.backend.shop.products`),
- die Sonderregel `prop_*` im Shop-Backend (Spalten mit diesem Präfix werden zu Checkboxen),
- ein Site-Modul, das nach der Migration selbst schreibt (polarity `module/cd`).

## Richtung

Ein Formular für eine Tabellenzeile folgt dem zusammengeführten Schema der Tabelle, nicht einer
Liste im Code.

- **Erweitern:** Eine Site ergänzt die Tabelle in ihrer eigenen `dbschema.json` — das Zusammenführen
  der Schemas über Module gibt es schon.
- **Welche Spalten:** nur aus Technischem abgeleitet, keine neue Kennzeichnung. Kandidat: die
  Spalten, die *ein anderes Modul* als der Besitzer der Tabelle beisteuert. Die eigenen kennt der
  Besitzer und zeigt sie selbst (mit seiner Logik: `start`/`end` als lokale Zeit, `all_day`
  abgeleitet); die fremden zeigt das Formular generisch. Primärschlüssel und Verweise
  (`x-qg-parent`) nie.
- **Feldart** aus JSON Schema: `type`, `format` (`uri`, `email`, `date`), `enum` als Auswahl,
  `boolean` als Checkbox, `maxLength`/`minimum` als Grenzen. Beschriftung aus `description`
  (Fallback: Spaltenname).
- **Prüfen** beim Speichern gegen dasselbe Schema; was ein Modul heute von Hand prüft
  (`cms.event` `set()`), soweit möglich ebenfalls daraus.
- **Anzeigen** bleibt Sache der Site (Templates, eigene Module); die eingebaute Darstellung zeigt,
  was sie kennt.
- **Werkzeug:** den vorhandenen `SettingsEditor` (Formular aus JSON Schema) auch für Zeilen nutzen,
  keinen zweiten Formulargenerator bauen.

Damit fielen `prop_*` und polarity `module/cd` weg; die Termin-Namen wären eine Spalte, die
polarity selbst erklärt.

## Offen

1. **Herkunft einer Spalte** muss zur Laufzeit bekannt sein (welches Modul sie deklariert). Prüfen,
   ob das Zusammenführen sie behält oder ob sie ergänzt werden muss.
2. **Mehrsprachige Werte** (polarity übersetzte `cd_name` per `L()`): als Text-ID wie die
   Seitentexte? Das bräuchte ein Merkmal im Schema — neues Vokabular, vorher klären.
3. **Wo das Formular steht:** Event-Widget, Backend-Detailseiten, Shop-Produkte — gemeinsam in
   `cms.backend` oder beim Kern der Zeilen (`DbRow`)?
4. **Reihenfolge:** zuerst Events (Event und Termin), dann Shop-Produkte als Prüfstein, ob es für
   beide trägt.
