# Layouts: Was bleibt, was fällt weg?

Untersucht wurden die tatsächlichen PHP-Templates, nicht nur die portierten TypeScript-Versionen. Alte Dateien sind ausschliesslich Referenzen. Aussagen betreffen den Quellcode, nicht das heutige Aussehen der öffentlichen Websites.

## Vanilla-CMS / Qino-PHP

| Quelle | Konkretes Muster | Übernahme / Ablehnung |
|---|---|---|
| [louiselouise custom.3](../../../../../../louiselouise/qg/cms.layout.custom.3/index.php#L1) | Globale oder lokale Seitenleisten, wählbares Float-/Tablelayout, Footerhöhen-Einstellung | Datenbesitz übernehmen; Layout-Engine und Footer-Höhensteuerung durch CSS ersetzen |
| [schmerzgangwaegg custom.1](../../../../../../schmerzgangwaegg/m/cms.layout.custom.1/index.php#L1) | Globale Navigation links, lokale plus globale Inhalte rechts, nummerierte Contents | Globale/lokale Kombination bleibt möglich; sprechende bestehende Namen statt Nummern |
| [schule custom.7](../../../../../../schule/qg/cms.layout.custom.7/index.php#L1), [CSS](../../../../../../schule/qg/cms.layout.custom.7/pub/handmade.css#L1) | Logo, globale Slideshow, lokale rechte Spalte; generated.css plus handmade.css; mobile Sidebar wird versteckt | Site-CSS als eigener Override; wichtige Sidebar-Inhalte mobil umordnen statt verschwinden lassen |
| [seiler custom.7](../../../../../../seiler/qg/cms.layout.custom.7/index.php#L1) | Header bewusst auskommentiert, Hauptinhalt vollbreit | Keine verpflichtende Header-/Logo-/Nav-Struktur zur Laufzeit; Template darf sie entfernen |
| [outdoor custom.6](../../../../../../outdoor/qg/cms.layout.custom.6/index.php#L1) | Header enthält freien Content und Sprachwahl; Content vollbreit | Header nicht als hartes Brandingobjekt modellieren; vorhandene Contents können jede Funktion übernehmen |
| [swingcopate custom.6](../../../../../../swingcopate/qg/cms.layout.custom.6/index.php#L1), [CSS](../../../../../../swingcopate/qg/cms.layout.custom.6/pub/custom.css#L1) | Globaler Banner/Video vor dem Header, Sprachen, schmale Lesebreite | Bereiche frei positionierbar; Hero gehört zum Inhalt, nicht zum Standardpflichtumfang |
| [sps custom.6](../../../../../../sps/qg/cms.layout.custom.6/index.php#L1) | Overlay-Hauptnavigation plus zweite Servicenavigation | Mehrere Navigationen zulassen, nicht doppelte Datensätze für mobile/desktop voraussetzen |
| [bioforskin custom.6](../../../../../../bioforskin/qg/cms.layout.custom.6/index.php#L1) | Warenkorbzählung und Drawer im Layout; zwei Footerzonen; Offlineprüfung | Freie Komposition übernehmen; Warenkorb- und Zugriffslogik bleiben in ihren Modulen |
| [v9 custom.9](../../../../../../v9/qg/cms.layout.custom.9/index.php#L1), [CSS](../../../../../../v9/qg/cms.layout.custom.9/pub/main.css#L1) | Bereits u2; globale linke Spalte, native Landmarks, flexibler Footer | Übergang zu u2 bestätigt: wenige Klassen ersetzen viel Basis-CSS; `@main` und Legacy-Scripts nicht kopieren |
| [Lascaux custom.9](../../../../../../projects/lascaux.ch/www/qg/cms.layout.custom.9/index.php#L1) | u1, Kontakt, Sprache, breiter Shopinhalt, zwei Footercontents | Auch eine Site ohne Hauptmenü ist ein gültiger Fall; Header kann als Serviceleiste dienen |
| [Lascaux custom.10](../../../../../../projects/lascaux.ch/www/qg/cms.layout.custom.10/index.php#L1) | u2, Breitenflag, kontextuelle Subnav, Shopdialoge und einzelne Seiten-ID-Abfragen | Subnav als separates Content-Modul; keine Shopzustände, Länderwahl oder Seitenfallunterscheidungen in der Hülle |

Die gemeinsamen Namen `container`, `head`, `content`, `foot` sind hilfreiche Anschlussstellen. Dagegen sind `l1_*`, `u1-*`, `.-pid123`, globale RTE-Styles, `Page(2)` und manuelle c1-Abhängigkeiten keine Grundlage für den neuen Standard.

[Alte Mobile-Navigation](../../../../../../swingcopate/qg/cms.layout.custom.6/pub/mob_nav/mob_nav.js#L1) reagiert auf mousedown/touchstart und schaltet eine HTML-Klasse. Sie bietet dadurch noch keine verlässliche Tastaturbedienung, Fokusführung oder verständliche Button-Semantik. Das robuste Grundprinzip „Links bleiben Links“ behalten; den Ereignisapparat nicht portieren.

## Aktuelles Qino

| Quelle | Stärke | Nicht als Standard übernehmen |
|---|---|---|
| [standard.2](../../../../module/cms.layout.standard.2/README.md#L1) | Nav4, Identity, vollbreiter main, Datei-API, Popover-Navigation ohne JS | Browser-/Editorabnahme offen; Homeziel an konkrete Baumstruktur anpassen |
| [standard.1](../../../../module/cms.layout.standard.1/template.html#L1) | Drei Contents, sehr kleines Template, lokale Dateikopie | Leeres Logo-Link, begrenzter gesamter main, obligatorischer Cookiebanner, Hover-Submenüs |
| [deck.1](../../../../module/cms.layout.deck.1/pub/main.css#L70) | Eigenständige Bildidee mit wenig Code | Sticky auf CMS-Wrapper-Tiefen, feste Headerhöhe, riesige h1 und Scrollstapel sind eine Spezialgestaltung |
| [luca](../../../../module/cms.layout.luca/template.html#L1) | Vollbreiter main, Popover, freier Action-Content | Vier feste Footer-Spalten und zweite Adresserfassung; Standard braucht diese Inhalte nicht |
| [claude1](../../../../module/cms.layout.claude1/plugin.ts#L36) | Identity-Logo mit Namensfallback | Checkbox/Label als Menübutton; Renderfunktion macht Strukturänderungen unnötig schwer |
| [custom.9](../../../../module/cms.layout.custom.9/plugin.ts#L23) | Vollständige Site-Eigenverantwortung | `data/index.ts` nötig für einfache HTML-Änderung, still abgefangene Importfehler |
| [system](../../../../module/cms.layout.system/plugin.ts#L13), [backend](../../../../module/cms.layout.backend/plugin.ts#L14) | Funktionale Speziallayouts für Verwaltung | Backend-Navigation/Toolbar nicht ins öffentliche Standardlayout ziehen |
| [Demo-Override](../../../demo/data/cms.layout.standard.1/template.html#L8) | Belegt, dass lokale Dateien tatsächlich vom gelieferten Template abweichen | Zusätzliches nav um Nav3 erzeugt verschachtelte nav-Landmarks; nicht blind Vorlage kopieren |
| [Murten Site-Template](../../../../../../projects/z3280-murten.ch/data/cms.layout.luca/template.html#L1) | Sprache und CTA ausserhalb des Menüs; Adresse aus identity; gemeinsame SVG-Definitionen | Standortgestaltung, Papierfilter und feste Home-ID gehören zur Site, nicht zur Hülle |

## Ergebnis

Übernommen werden Datenbesitz aus den PHP-Layouts, einfache Dateianpassung aus standard.1, vollbreiter Inhaltsfluss aus luca und zentrale Markeninformationen aus identity. Nicht übernommen werden die Summe aller Funktionen, numerische Seitenabhängigkeiten oder eine Sammlung von Layoutschaltern.

Die Render-/Widget-/Editorlogik ist in Standard, Deck und Luca nahezu identisch. Trotzdem jetzt keine Layout-Factory planen: drei kleine Verbraucher belegen Wiederholung, aber noch keinen Bedarf für eine neue öffentliche Abstraktion. Erst beim tatsächlichen Implementieren den kleinsten gemeinsamen internen Anteil prüfen.
