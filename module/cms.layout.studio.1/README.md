# cms.layout.studio.1

Open *Settings → Design → Set up website*, or visit a Studio page in edit mode with
`#studio-setup`. Preview changes on the page, undo, cancel or apply. The bar edits the
logo, brand colors, scheme, fonts and navigation. [design.js](pub/design.js) lists the
remaining choices. Unknown settings are ignored.

The first h1 in the main sections fits its column with u2-textfit. A section title stays
editable inside the wrapper. In a rich text editor the title stays plain until viewing,
so no wrapper is saved with the words. Header, section and footer share the same
u2 width and inset unless site CSS goes full bleed. A single content
block spans the columns when the separate section heading is empty.

## Site CSS

With WRITE access to the layout page, edit short rules like
`section:nth-child(2) .u2-grid { grid-template-columns: 2fr 1fr }`.
[The prompt](lib/compose.ts) lists the grammar. [The filter](lib/css.ts) parses with
PostCSS and rebuilds rules under Studio's content root. Only a checked pair like
`body { color: #102820; background-color: #fff7dd }` can set the colors of the whole
Studio skin, including navigation and legal links. Preview and save use the same
filter. Preview and Apply bind numbered sections to the displayed CMS nodes, e.g.
`section[qcms-id="42"]`. Moving the section keeps its rules. Removing it leaves
them inactive. Plain `section` rules are site-wide and grid items still count by position.
Existing positional sheets keep working until applied on the home page. Custom files stay with ADMIN.

[The site copy](lib/site.ts) is the CMS's own `data/cms.layout.studio.1/pub/main.css`.
Apply replaces it by rename and advances the asset revision. *Previous CSS* previews
the latest fileEditor backup. Apply to restore it. These backups expire with temporary
files. An empty field resets to the module defaults.

## Optional AI

A text model returns fonts and CSS in one response. The first line selects two
[catalog](pub/fonts.json) families, saved like a manual choice. The bar includes
section structure, selected fonts and current checked styles in the same 1500-character
budget. Rules bound to other sections stay outside the prompt and survive a new suggestion. Longer sheets can be cut short. CSS can refer to `var(--font-2)` for headings
and `var(--font-1)` for text. The site serves the fonts through uncdn. A website in the wish can supply copy and a logo through [visit](lib/visit.ts)
and an optional `setReader(app, reader)`. Rewriting copy always requires opting in.

For the first design call `designFor(app, wish, { page, signal, image, review })`.
Describe the actual sections in `page`. Only set `image: true` to request a separate brief and sketch.
A trusted host can pass `review(css, fonts)` to render the checked sheet in isolation and
return `{ wide, narrow, checks }` with 1440 and 390 px image data URLs and findings.
Throw on failed checks that must prevent saving. At most two revisions are made.
Without a renderer no screenshots are requested. The CMS bar uses the on-page preview.
