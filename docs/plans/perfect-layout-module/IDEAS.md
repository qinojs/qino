# Ideen, nach wiederholter Vereinfachung

Jede Idee wurde auf Bedarf, Häufigkeit, einfachere Alternative und gemeinsame Nutzung geprüft. Empfehlungen sind bewusst konkret. Bei neuer Evidenz dürfen sie geändert werden.

| Idee | Erst attraktiv, weil | Vereinfachte Entscheidung | Weiterführende Erkenntnis |
|---|---|---|---|
| Theme-Konfiguration mit vielen Optionen | Farbe, Breite, Header, Footer steuerbar | Identity + vorhandene CSS-Tokens + HTML | Anpassbarkeit braucht nicht für jede Eigenschaft ein Formular |
| Regionschema / Slots registrieren | Konsistenz und Editorführung | Benannte cms-conts sind bereits die Inhaltspositionen | Die Templateanordnung selbst ist die Dokumentation; doppelte Registrierungen können auseinanderlaufen |
| Variantenengine für Header/Footer | Mehr Designs wiederverwenden | Ein Starttemplate, kopierbare kleine Rezepte | Unterschiedliche Designs brauchen meist nur andere HTML-Anordnung und CSS |
| Alles in eine Hauptbreite | Einfache Artikelseite | Hülle vollbreit, Section begrenzt Inhalt | Derselbe Abschnitt kann Fläche UND Inhaltsrahmen bilden; Hero braucht keinen Sonderpfad |
| Desktop-/Mobilnavigation separat | Bequeme Gestaltung | Eine Liste, Popover als Darstellung derselben Liste | Ein Datenbestand vermeidet doppelte Active-/Sprachzustände |
| JS-Überlaufmessung | Passt zu beliebigen Logos/Labels | Wickeln plus ein nachvollziehbarer kompakter Zustand | Weniger präzise Optimierung kann robuster sein; nicht jede schöne Ausrichtung braucht Messung |
| Stickyheader plus Höhenvariable | Menü jederzeit erreichbar | Statischer Defaultheader | Entfernt zugleich Anchoroffset, Scrollmessung und kleine-Viewport-Sonderfälle |
| Deep Dropdown | Kleine Headerfläche | Toplinks plus aktive Unterseiten sichtbar | Sichtbarkeit ist einfacher als zusätzliche Interaktionszustände; Katalogsites dürfen eigenen Nav-Content liefern |
| Universeller Home-Resolver | Niemand muss Linkziel anfassen | Bestehendes Templateziel und explizite Anpassung an Sitebaum | „Home“ ist eine Siteentscheidung; ohne Vertrag lieber keine automatische Baumheuristik als Wahrheit ausgeben |
| Neues Platzhalterfeld für jedes Detail | Beliebige Werte im Template | Vorhandene Identity-Platzhalter verwenden | Logo und Name zusammen erzeugen bereits einen sinnvollen sichtbaren Fallback |
| Auto-Loader komplett entfernen | Kleiner fixer Assetumfang | Hülle explizit, freie Inhalte dynamisch | CMS-Nutzer dürfen neue Komponenten hinzufügen, ohne einen Buildschritt zu kennen |
| Zwei Versionen als Isolation | Editor stabil, Site unabhängig | Ein geprüfter gemeinsamer Pin zunächst | URL-/Importmaptrennung ist nicht die gleiche Grenze wie CSS/Custom-Elementregistry |
| Komplett eigene Sidebars | Viele alte Sites verwenden sie | Gewöhnlicher Content mit node=layout oder lokal | Datenbesitz löst dieselbe Aufgabe auch für CTA, Footer, Banner |
| Cookiebanner immer dabei | Wirkt vollständig | Nur bei tatsächlicher Dienstintegration | Vollständig heisst passende Funktionen, nicht vorsorglich alle Widgets |
| HTML-Includes / Loops im Parser | Wiederverwendung | Bestehende CMS-Contents und deren Module | Inhaltskomposition ist bereits da; Parser muss keine zweite Runtime werden |
| Templateupdates automatisch mergen | Site bleibt aktuell | Sitekopie respektieren, menschlicher Dateidiff | Strukturhoheit der Site ist wichtiger als scheinbar wartungsfreie Synchronisation |
| Layoutfactory | Duplikate in drei Modulen | Kleinsten internen Anteil erst bei Umsetzung prüfen | Wiederholung allein definiert noch keine gute öffentliche API |

## Verworfen nach Gegenprüfung

- JS-Erweiterung, die per `matchMedia` das `popover`-Attribut setzt und entfernt: ein zweiter Breakpoint, Fokusverwaltung und Editor-Neuinitialisierung. Das statische `popover` mit CSS-Neutralisierung im breiten Zustand braucht nichts davon; u2s `opacity` liegt im Layer und wird von `all: unset` überstimmt.
- Nav4 beim Rendern auf `pathOnly` setzen: Schreibzugriff plus Template-Analyse im Layout. CSS über `cmsInside` zeigt dasselbe.
- `cms-cont` um frei erfundene Init-/Navattribute erweitern: vorhandener Renderer ignoriert diese; die Anordnung wäre nur scheinbar ausführbar.
- Main bei jeder leeren Kinderliste nachfüllen: verhindert absichtliches Entfernen.
- Sidebar auf Mobilgeräten einfach verstecken: spart Gestaltung, verliert aber Inhalt.
- Numerische Content-IDs als Designsystem: funktioniert auf einer Installation und versagt auf der nächsten.
- Ganze u2-Themes ungeprüft importieren: alte Variablen, globale Regeln und externe Fonts sind versteckte Zusatzannahmen.

## Wann diesen Entwurf neu prüfen?

Ein konkretes Projekt benötigt verschiedene Seitentemplates mit denselben globalen Inhalten; Navigation muss einen sehr grossen Katalog interaktiv aufschliessen; oder mehrere unabhängige Sites brauchen nachweislich dieselbe Erweiterung. Dann am konkreten Beispiel zuerst die bestehenden Node-/Content-/Template-Mittel ausschöpfen. Neue APIs nur mit ausdrücklichem Auftrag, nicht aus dieser Ideensammlung ableiten.
