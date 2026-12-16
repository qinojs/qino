# Kleine Rezepte mit vorhandenen Mitteln

Anpassungen im Site-Template von `cms.layout.standard.2`, nur mit heutigen Parserkonstrukten.

## Sprachwahl und CTA

In der Headerreihe ausserhalb von `#head-nav` einfügen:

```html
<cms-cont name=lang module=cms.cont.lang.choose node=layout />
<cms-cont name=action module=cms.cont.text node=layout />
```

`cms.cont.lang.choose` liefert bei einer Sprache bereits einen leeren Span und verwendet die aktuelle CMS-Seite für Sprachlinks. Es braucht keinen Layout-Schalter. action kann später ein Formular, Shopcontent oder ein anderer Cont werden; `module=` ersetzt vorhandene Module nicht.

## Lokale oder globale Sidebar

Die gesamte Main-Zeile im Site-Template ersetzen:

```html
<div class="u2-width u2-flex">
  <main id=content tabindex=-1><cms-cont name=main /></main>
  <aside><cms-cont name=right /></aside>
</div>
```

Für globale Inhalte lediglich `node=layout` an `cms-cont` ergänzen. Das Scopeattribut löst dieselbe Aufgabe wie früher colRight=global, ohne eine neue Einstellung. Hauptinhalt zuerst im DOM; auf kleinen Ansichten folgt die Sidebar. CSS lokal am vorhandenen Wrapper: main flexibel mit `min-inline-size:0`, aside begrenzt, Umbruch zulassen. Nicht ungefragt wichtige Inhalte mobil verstecken.

## Vollbreite Fläche, schmaler Inhalt

Ein Site-Content kann gewöhnliches HTML benutzen:

```html
<section u2-skin=light>
  <div class=u2-width>
    <h2 cms-text=title if></h2>
    <cms-cont name=main />
  </div>
</section>
```

Hintergrund gehört dem äusseren Abschnitt. Inhalt bekommt `.u2-width`. `u2-skin` aktiviert die vorhandene Bereichsthematik; gewünschte Farbe in Site-CSS am Abschnitt definieren. Kein Layout-Breitenflag und kein Escape aus einer umschliessenden max-width.

## Footer und Identity

Ein Footer kann zunächst komplett aus `foot` bestehen. Braucht die Site strukturierte Adresse, im Template ergänzen:

```html
<address>{{identity.organization.address.formatted}}</address>
```

Leere Identity liefert leeren Inhalt. Der Parser hat kein allgemeines cms-if für Platzhalter; kein solches Attribut erfinden. Optionalen leeren Wrapper bei der konkreten Site vermeiden oder die Adresse als passenden Content ausgeben. Gesetzliche Angaben werden nicht aus diesem visuellen Beispiel abgeleitet.

## Lesebreite und Marke

```css
html {
  --width: 60rem;
}
#content article.u2-width {
  --width: 42rem;
}
```

Dies sind frei wählbare Beispielwerte, keine Frameworkkonstanten. Für Marke vorzugsweise identity setzen; CSS kann vorhandene Variablen bewusst überschreiben. Zusätzliche Fonts und externe Assets gehören samt CSP in die bestehende Assetintegration, nicht als versteckte Abhängigkeit in den HTML-Ausschnitt.

## Sites ohne Navigation

Header oder nur den nav-Anschluss im Site-Template entfernen; ohne `#head-nav` bleiben die Popover-Regeln wirkungslos. Das CMS darf die entfernten Bereiche nicht heimlich neu ausgeben oder ihre Daten löschen. Ein Hero kann vor oder innerhalb von main stehen. Ein Cookiebanner wird nur nach tatsächlicher Consent-Integration eingebunden.
