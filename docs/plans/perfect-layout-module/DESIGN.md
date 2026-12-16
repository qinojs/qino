# Entwurf Standardlayout

Ein HTML-Template, ein Stylesheet, kein eigenes JavaScript. Qino besitzt Inhalte und Rechte, u2 die
Basisgestaltung, die Site ihre Anpassungen.

## Entscheidungen

**Drei Anschlüsse als Anfang, kein Regionschema.** `nav` und `foot` global (`node=layout`), `main` pro Seite.
Das Template darf Anschlüsse entfernen, ergänzen, Module wechseln; nichts wird zur Laufzeit erzwungen.
Sprachwahl, Suche, CTA, Sidebar, Shop sind gewöhnliche Contents ([Rezepte](RECIPES.md#L1)).

**Vollbreiter main, Sections begrenzen.** `main` hat keine `.u2-width`; Header/Footer und Sections schon.
Vollbreite Flächen brauchen so weder Ausbruch noch Flag.

**Startinhalt nur für ein neues flexible-main.** [plugin.ts](../../../module/cms.layout.standard.2/plugin.ts#L27)
merkt sich vor dem Rendern, ob `main` fehlt. Hat das Template es dann als `cms.cont.flexible` angelegt,
bekommt es eine Section mit Text und editierbarem h1 (Seitentitel je Sprache, einmalig) und wird neu
gerendert. Das Template bleibt damit die einzige Quelle für Modul und Ort von `main` — kein zweiter
Template-Interpreter im Layout. Geleertes main bleibt leer (`__inited`).

**Navigation ohne JavaScript.** `#head-nav` trägt `popover`, die Buttons `popovertarget` — deklarativ.
Das [CSS](../../../module/cms.layout.standard.2/pub/main.css#L27) neutralisiert den Popover standardmässig
(`all: unset`) und zeigt eine normale Linkliste; nur unter dem Breakpoint *und* mit Popover-Support
wird er zum Panel. Escape, Light-Dismiss, Fokusrückgabe und Top-Layer liefert der Browser. Kein
Breakpoint im JS, kein SelectorObserver, keine Neuinitialisierung im Editor, keine Site-JS-Datei.
Unterebenen nur entlang des aktuellen Pfads — per CSS über Nav4s `cmsInside`/`cmsActive`, damit die
Layout-Seite keine Nav4-Settings beim Rendern schreiben muss.

**Kein Asset-Umsortieren.** CMS registriert Layout- und Site-CSS vor `render()`, u2 danach. Die u2-Basis
liegt in `@layer normalize`, das Layout-CSS arbeitet mit ids — die Reihenfolge ist egal.

**u2 eigens gepinnt.** `U2_VERSION` in plugin.ts, wie standard.1: ein CMS-Update ändert das Aussehen
nicht. Der Designer-Agent liest den u2-Index derselben Version; beide zusammen bumpen.

**Branding aus identity.** Farben/Schrift via `u2.identityCss()`, Logo + Name nebeneinander, Fallback
„Home“ mit `<a href="/">`.

**Site übernimmt Dateien.** `moduleTemplate.create()` kopiert beim ersten Editrender Template und
Site-CSS. Gelöschtes Template → geliefertes, bis es im Panel wieder geöffnet wird (schreibt den Ausgangsinhalt); leere Datei → bewusst leer; Updates überschreiben nie.
Datei-API ([api.ts](../../../module/cms.layout.standard.2/api.ts#L1)) für HTML/CSS: GET schreibt nicht,
liefert bei fehlender Datei den Ausgangsinhalt; Rechte = WRITE auf der globalen Layout-Seite.

**Nicht im Standard:** Cookiebanner, Slider, Pflicht-Hero, Sticky-Header, Hover-Dropdowns, feste
Footer-Spalten, Breiten-/Spaltenflags, Farbeditor, Template-Loops/Includes, neue Core-APIs.

## Offen

**Browserabnahme** (bisher nur Integrations- und API-Tests):
- Popover-Neutralisierung: Linkliste breit sichtbar und im Accessibility-Tree; Tabfolge; Wechsel
  schmal→breit bei offenem Panel (bleibt im Top-Layer bis zum nächsten Klick — akzeptabel?)
- Ohne Popover-Support: Liste sichtbar, Buttons versteckt
- Lange Labels, 320px / 400% Zoom, RTL, Print, Kontrast extremer Markenfarben hell/dunkel
- Editmode: Panel, Inline-Editing im Popover, keine u2-Versionskollision

**Vorschläge ausserhalb des Moduls** (nicht umgesetzt, brauchen OK):
- [moduleTemplate.create](../../../module/cms.templateParser/moduleTemplate.ts#L26) kopiert nur, solange der
  Datenordner fehlt — legt ein anderes Feature ihn vorher an, entsteht nie eine Site-Kopie. Pro Datei
  prüfen wäre robuster, ändert aber das „gelöscht bleibt gelöscht“-Verhalten.
- [templateParser-README](../../../module/cms.templateParser/README.md#L172) nennt `layoutOptions`, das nicht
  mehr existiert.
- Template-Labels („Skip to content“, „Menu“, „Close“) sind englisch; der Parser hat keinen
  Übersetzungsplatzhalter.
