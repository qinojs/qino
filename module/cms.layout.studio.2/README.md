# cms.layout.studio.2

The base of a site in one form: logo, colors, fonts, measures, header, navigation, footer and the look of every element. Its content is not
designed here. Ordered by Tobias on 30.12.2026 as the successor of [studio.1](../cms.layout.studio.1/README.md); both exist until one is dropped.

## Layers

Each builds on the one above and can be set by hand (`LAYERS` in [design.js](pub/design.js)):

1. Base values: colors, type, width and spacing
2. Frame: header, navigation, footer
3. Elements: shapes, buttons and fields, cards and tables
4. Style: CSS above the values, for ground, frame and type. Optional, removed with one click. Cards, tables, fields and buttons stay plain:
   how a single one stands out is decided where it is used

`OPTIONS` is the only list of what can be set. The bar, the stored settings, the prompt, the data attributes on `#container` and the variables
`--set-…` all come from it. A list is a choice, `[least, most, default, unit]` a number.

## CSS

[main.css](pub/main.css) keeps its rules inside `:where()`: `th { … }` in a site's CSS wins. That CSS is filtered ([css.ts](lib/css.ts)):
nothing for a single section (`qcms-id`), no words in `content`, nothing the form sets, nothing from elsewhere.

## AI

Optional. It fills in the same form, values only (`base`). The style is a step of its own (`style`), asked for separately. What the owner set by hand in this visit it is told, and it
can't change it. A style is measured with the sample page on a desk and a phone ([check.js](pub/check.js)) and mended once, if that helps.

## Sample page

[sample.js](pub/sample.js) has every element once, in place of the content while the bar is open. It is never stored.
