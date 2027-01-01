# cms.layout.studio.1

Open *Settings → Design → Set up website*, or visit a Studio page in edit mode with
`#studio-setup`. Preview changes on the page, undo, cancel or apply. The bar edits the
logo, brand colors, scheme, fonts and navigation. [design.js](pub/design.js) lists the
remaining choices. Unknown settings are ignored.

Titles have a normal size. `h1 { --fit: 1 }` in the site CSS lets the first h1 fill its
column with u2-textfit. In a rich text editor the title stays plain until viewing, so no
wrapper is saved with the words.

## Site CSS

What it looks like is free, how it works is not. [The filter](lib/css.ts) parses with PostCSS
and rebuilds the sheet inside `@scope`: selectors only match below the page, never the login or
the CMS. On `html` and `body` only variables, fonts, colors and backgrounds count. Drawings may be
embedded as `url("data:image/svg+xml,…")`, nothing is loaded from elsewhere. Preview, save and AI
use the same filter. Contrast and readability are not checked by it.

`main.css` proposes, a design decides: keep what is taste in `:where()`, or a design has to fight it.
Address a section by its `[qcms-id="42"]`, then it keeps its look when it is moved. The frame has its
own measure with a variable: `header { --width: 90rem }`.

[The site copy](lib/site.ts) is the CMS's own `data/cms.layout.studio.1/pub/main.css`.
Apply replaces it by rename and advances the asset revision. *Previous CSS* previews
the latest fileEditor backup. Apply to restore it. These backups expire with temporary
files. An empty field resets to the module defaults. A sheet the filter would change counts
as hand-written: the bar leaves it alone, custom files stay with ADMIN.

## Optional AI

[The prompt](lib/compose.ts) says only what a model cannot know: how the CSS of u2 and of the layout
work ([lib/u2.css](lib/u2.css), the version pinned in `plugin.ts`), the HTML of the page, its current CSS
and the wish. No rules of taste: they make all sites alike. *Show ideas first* asks for six ideas that
differ in their means. The one chosen becomes the design. Rules for sections of other pages stay outside
the prompt and survive a new design.

A strong model needs minutes. The answer is made [in the background](lib/jobs.ts) and the bar asks for it.
With `dev: true` the bar offers all text models and shows errors and the time taken.

A website in the wish can supply copy and a logo through [visit](lib/visit.ts) and an optional
`setReader(app, reader)`. Rewriting copy always requires opting in. For the first design call
`designFor(app, wish, { page, signal })` with the sections described in `page`.
