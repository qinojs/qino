# Andere Systeme: Prinzipien übernehmen, Mechanik klein halten

Offizielle Dokumentation am 2. Oktober 2026 gelesen. Die Ableitung für Qino ist eine eigene Entwurfsentscheidung, keine Behauptung über eine vorhandene Qino-Funktion.

| System / Quelle | Nützlicher Gedanke | Entscheidung für Qino |
|---|---|---|
| [WordPress Theme Structure](https://developer.wordpress.org/themes/core-concepts/theme-structure/) | Templates, gemeinsame Teile und einsetzbare Patterns haben unterschiedliche Aufgaben | Hülle, globale CMS-Contents und Beispiele unterscheiden; keine neue theme.json neben identity und CSS |
| [WordPress Templates](https://developer.wordpress.org/themes/templates/templates/) | Anpassbare Seitenstruktur mit wiederverwendbaren Teilen | Site übernimmt Template-Datei; keine komplette Templatehierarchie für Seite/Archiv/Fehler zusätzlich zum CMS-Rendering |
| [WordPress Patterns](https://wordpress.org/documentation/article/site-editor-patterns/) | Wiederverwendbare Anordnungen senken Einstiegsaufwand | Kleine nachvollziehbare Beispielrezepte; vorerst kein Patternkatalog mit Import-/Sync-Protokoll |
| [Kirby Snippets](https://getkirby.com/docs/guide/templates/snippets) | Kleine gemeinsame Teile und benannte Inhaltspositionen halten Templates lesbar | Qino hat bereits benannte Contents; keine zweite Slot-Engine oder Include-Syntax notwendig |
| [Kirby Page Builder](https://getkirby.com/docs/guide/page-builder) | Blöcke und ihre Anordnung bleiben vom übergeordneten Seitentemplate unterscheidbar | Hauptinhalt darf aus beliebigen Content-Modulen bestehen; Standardlayout besitzt keine eigene Blockdatenbank |
| [Drupal Regions](https://www.drupal.org/docs/develop/theming-drupal/adding-regions-to-a-theme) | Inhaltsbereiche lassen sich ausgeben; Änderungen an Bereichsdefinitionen haben Auswirkungen auf zugeordnete Blöcke | Bestehende Content-Namen erhalten; keine redundante Regionsregistrierung. Weggelassene Contents bleiben Daten, werden nicht automatisch gelöscht |
| [Drupal Theme Structure](https://www.drupal.org/docs/develop/theming-drupal/drupal-theme-folder-structure) | Präsentation und Assetdeklaration sind unterscheidbar | Qinos vorhandene Modul-/Responseassets verwenden; keine eigene Libraries-Datei |
| [Astro Layouts](https://docs.astro.build/en/basics/layouts/), [Styles](https://docs.astro.build/en/guides/styling/) | Kleine Hülle plus eingesetzter Inhalt; Styles können auf Komponenten begrenzt sein | Layout-CSS an seine Hülle binden. Kein Astro-Compiler, keine künstliche Slot-API nötig |

## Webstandards als Korrektiv

[WAI Disclosure-Navigation](https://www.w3.org/WAI/ARIA/apg/patterns/disclosure/examples/disclosure-navigation/) behandelt normale Site-Navigation als Links und ausdrücklich nicht als ARIA-menu. Daraus folgt: Linkaktivierung und Öffnen von Unterpunkten nicht vermischen. Ein Hoverpanel allein ist kein fertig bedienbares Menü.

Die [Popover-Dokumentation](https://developer.mozilla.org/en-US/docs/Web/API/Popover_API/Using) beschreibt Top-Layer, native Trigger und das Verbergen geschlossener Popover. Das Verbergen ist eine UA-Regel (`display:none`) — Autoren-CSS kann sie im breiten Zustand aufheben, die Links bleiben dann normale, sichtbare Liste. Browserabnahme prüft den Accessibility-Tree.

[Reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html): Gewöhnlicher Inhalt muss bei einer effektiven Breite von 320 CSS-Pixeln ohne Verlust umbrochen werden. [Target Size Minimum](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html): 24 CSS-Pixel sind die AA-Grundgrösse, mit dokumentierten Ausnahmen. 44 Pixel sind eine Komfortempfehlung beziehungsweise das Enhanced-Kriterium, nicht die allgemeine AA-Mindestanforderung. [Contrast Minimum](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html): Normaler Text braucht grundsätzlich 4.5:1, grosser Text 3:1.

Für die Umsetzung: keine Konformität aus CSS-Tokens ableiten. Tastatur, Fokus, Vergrösserung, lange Beschriftungen und echte Farben prüfen. Diese Anforderungen machen das Standardlayout benutzbar, ohne einen neuen Konfigurationsapparat zu brauchen.
