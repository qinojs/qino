# Qino: Anschlusspunkte des Standardlayouts

Stand: 2. Oktober 2026. Quellcode und Standard.2-Integration geprüft. Links beziehen sich auf den untersuchten Arbeitsstand, nicht auf eine unveränderliche Release-Version.

## Verantwortlichkeiten und belegte Anschlusspunkte

| Stelle | Verhalten | Konsequenz für ein Layout |
|---|---|---|
| [cms/render.ts](../../../../module/cms/lib/render.ts#L8) | Request-Seite, Redirects, Fehlerseiten, Zugriff, Titel, Metadaten, hreflang; danach `mainNode.html()` | Layout liefert einen Body-Ausschnitt; keine zweite Dokumenthülle oder SEO-Pipeline |
| [Node.html](../../../../module/cms/lib/Node.ts#L173) | Lesbarkeit, Rekursionsschutz, Modul-CSS/JS, Site-CSS, Renderpfad | Inhalte über CMS rendern, keine eigene Rechte- oder Assetverwaltung |
| [Node.htmlPrepared](../../../../module/cms/lib/Node.ts#L197) | Injiziert `qcms-id`, `qcms-mod`, Edit-/Dropmarker; sichtbare Contents erhalten Anchor-ID | Genau ein Root; keine Designs an numerische IDs oder zufällige Wrapper-Tiefen binden |
| [Node.cont](../../../../module/cms/lib/Node.ts#L749) | Benannter Child wird bei Bedarf angelegt; vorhandene Module bleiben erhalten | `main`, `nav`, `foot` weiterverwenden; Namen sind Datenidentität, keine dekorativen CSS-Hooks |
| [CMS.layoutPage](../../../../module/cms/lib/CMS.ts#L90) | Eine globale Seite pro Layout-Modul unter Systemseite; legt sie bei Bedarf an | Globale Inhalte pro App und Layout, lokale Inhalte pro Seite; kein Prozessglobal |
| [Node.parent/page](../../../../module/cms/lib/Node.ts#L283) | `page()` umschliessende Seite, `parent(n)` absoluter Baumlevel | `parent(1)` ist kein universeller Begriff für Home |
| [Parser-README](../../../../module/cms.templateParser/README.md#L19), [Renderer](../../../../module/cms.templateParser/render.ts#L43) | Text, Bilder, Children, Links, Zielnode, deklarierte Platzhalter | Bestehendes HTML-Vokabular reicht; keine neue Template-Sprache |
| [moduleTemplate](../../../../module/cms.templateParser/moduleTemplate.ts#L13) | `data/<module>/template.html` und `pub/main.css`; lokale Datei vor geliefertem Template | Site übernimmt Struktur; Updates überschreiben ihre Dateien nicht |
| [moduleTemplate.create](../../../../module/cms.templateParser/moduleTemplate.ts#L26) | Kopiert nur, solange der Datenordner noch nicht existiert | Vorhandener Ordner ohne Template verhindert Erstanlage; leere Datei ist ein Override; Löschen bedeutet Fallback |
| [Parser-Cache](../../../../module/cms.templateParser/mod.ts#L17) | Lokal mtime-basiert; remote pro Prozess; nur AST geteilt | Kein requestabhängiger Inhalt im Cache; lokale Änderungen nächster Request |
| [ResHtml](../../../../module/core/lib/ctx/ResHtml.ts#L28) | Head, Inline-CSS, dann Styles in Set-Reihenfolge, danach Scripts | Asset-Reihenfolge und Cascade getrennt beurteilen |
| [u2.assets/identityCss](../../../../module/u2/mod.ts#L45) | Pinbare u2-Dateien, CSP-Freigaben, Brandingvariablen | Adapter verwenden; keine URLs/CSP in Template improvisieren |
| [Identity-Platzhalter](../../../../module/identity/lib/template.ts#L25) | Name, Kontakt, Adresse, Logo als Text/HTML und Logo-URL | Markenname/Logo aus derselben Quelle, nicht ein zweites Logo-Upload im Standard |
| [Nav4](../../../../module/cms.cont.nav/plugin.ts) | Aktuelle Seite und Start getrennt, Baumwurzel als Default, sichtbare/lesbare Einträge, tatsächliche Unterlisten | Neue Layouts verwenden Nav4; Pfaddarstellung per CSS über `cmsInside`/`cmsActive` |
| [Nav3](../../../../module/cms.cont.nav/plugin.ts) | CMS-Baum, Rechte, Titel, Startseite/Level, Tiefe, Active-/Inside-Klassen | Layout gestaltet Navigation; Daten und Links bleiben im Content-Modul |
| [Flexible](../../../../module/cms.cont.flexible/plugin.ts#L35) | Kinder in Reihenfolge; optional einmalige Initialisierung | Keine zweite Blockliste im Layout |
| [Section](../../../../module/cms.cont.section/template.html#L1) | `section.u2-width`, optionaler Titel, flexible Kinder | Layout muss auch vollbreite Inhalte zulassen |
| [Image2](../../../../module/cms.image/mod.ts) | Eigenes Bild-Element, Assets, noscript-Fallback, Transformation | Kein natives img annehmen, wenn `cms-image` benutzt wird |
| [File-Widget](../../../../module/cms.layout.standard.1/plugin.ts#L67), [Test](../../../../module/cms.layout.standard.1/tests/render.test.ts#L77) | Globale Layout-Seite entscheidet WRITE; editorUrl erteilt Session-Fähigkeit | Page-Schreibrecht allein erlaubt keine globale Templateänderung |

## Beobachtungen, die den Entwurf verändern

1. **Navigation im globalen Layout ist nicht automatisch Seitennavigation.** Nav3 fällt ohne Startparameter auf `node.page()` zurück, also auf die System-Layout-Seite. `startLevel` wird per Truthiness gelesen; Level 0 ist trotz Schema nicht wirksam. Default `filter_visible` leer zeigt alle lesbaren Einträge. Nav4 liefert für neue Navigationen Baumwurzel und sichtbare Seiten als Default. Bestehende Nav3-Contents werden nicht umgestellt. Kein erfundener `cms-cont`-Parameter: der Parser übergibt lediglich den Modulnamen.
2. **Assetregistrierung erfolgt vor dem Layout-Renderer.** Erst Modul-CSS, dann Site-CSS, dann u2 aus `render()`. Behauptung „Site-CSS zuletzt“ wäre falsch. Die u2-Basis liegt in `@layer normalize` (1.5.20 geprüft) und verliert ohnehin; nur die unlayered Utilities (`width`, `flex`) können gleich spezifische Site-Regeln überschreiben — daher ids in Layout-/Site-CSS.
3. **Globale Layoutinhalte können Schreibvorgänge beim Lesen auslösen.** `layoutPage()` und `cont()` legen fehlende Nodes auch für Besucher an. Vorabinitialisierung und Wiederholung testen; keine reine Lesefunktion behaupten.
4. **Template-HTML ist vertrauenswürdiger Entwicklercode.** Platzhalter werden nach Kontext escaped, Attribute ebenso. Das ersetzt keine URL-Policy und macht Template-Dateien nicht zu einer Sandbox für untrusted Autoren. Generierte CMS-Inhalte werden nicht erneut als Template ausgewertet.
5. **Parser ist klein, kein Browser-HTML-Parser.** Explizit geschlossene Tags verwenden. Kommentare werden entfernt; Hilfestexte gehören zusätzlich in die Anleitung. Ein Root ist dokumentierter Vertrag, nicht vom AST strikt erzwungen.
6. **Logo kann heute ohne neue API funktionieren:** `{{identity.brand.logo|Site name}}` bietet Bild-HTML und Textfallback; `{{identity.name|Site name}}` hält den leeren Fall verständlich. Fallback ist einfacher Text, kein verschachtelter Platzhalter.
7. **Layouts und Contents bleiben ersetzbar.** `module=` in `cms-cont` ist nur die Erstbelegung; ein später geändertes Modul wird nicht zurückgesetzt. Genau diese Eigenschaft macht das Standardlayout generisch.

## Bereits vorhandene Prüfung

[Standard-Tests](../../../../module/cms.layout.standard.1/tests/render.test.ts#L41) prüfen Ausgabe, Assets, Kopie, lokalen Vorrang und Editorrechte mit Fakes. Sie beweisen weder Baumnavigation auf einer realen Installation noch Tastaturverhalten, Layout bei Zoom oder visuelle Qualität. Parser hat gesonderte Parse-/Render-/Load-/ModuleTemplate-Tests. [Standard.2](../../../../module/cms.layout.standard.2/tests/render.test.ts#L1) ergänzt echte CMS-Bäume, Tenanttrennung, Template-Vorrang und Startinhalt. [Datei-API-Tests](../../../../module/cms.layout.standard.2/tests/api.test.ts#L1) prüfen globale Rechte, HTML/CSS und monotone Revisionen. Tastaturverhalten und visuelle Qualität brauchen weiterhin die Browserabnahme.
