# cms.layout.studio.1

A frontend layout that is set up by clicking. *Settings → Design → Set up website* opens a bar beside the page, and the
page shows every choice at once. Nothing is stored before *Apply*. In edit mode the address `#studio-setup` on such a
page opens it too, for a first visit.

Each row of the bar offers a few choices at once. All of them open beside it: under the mouse, or with a click on its
title, which keeps them open. On a phone they cover the bar.

- **At the top** are the three ways that change many choices at once: in words, from a logo, by chance. A line below says so
  and what just happened.
- **In words:** where the app has a model ([ai](../ai/), optional), the owner describes the website or asks for a change.
  In one call the model weighs the choices that are here, one question per aspect ([pub/wish.js](pub/wish.js)); its
  likeliest answers become up to three suggestions. It chooses only what is there, and a logo's colors stay unless others are asked for.
- **An old website:** its address in the wish. Its home page and the first pages it leads to are read
  ([lib/visit.ts](lib/visit.ts), scripts not run); its logo is taken where there is none yet. `setReader(app, reader)` reads it
  another way, where the app reaches no other server itself.
- **Texts:** with the box below the wish, a model also rewrites the texts of the page ([lib/texts.ts](lib/texts.ts)): same HTML, new
  words, only what it was told. It is on at the first visit, when they are samples, and only for a wish that describes the website.
  What the owner changes by hand meanwhile stays. *Apply* stores them, and translates them into the site's other languages.
- **Logo:** uploaded or dropped. Its colors are read in the browser ([pub/colors.js](pub/colors.js)) and become
  suggestions. A dark logo gets a white plate on dark pages.
- **Colors:** a suggestion, or main color, accent and background one by one. They are the brand of `identity`, so mails
  and other modules have them too. Colors taken from a suggestion follow a new logo; colors set by hand stay, and the new
  logo's are one click away. Nothing stores which it is: the colors still equal a suggestion, or they do not.
- **Light, dark or by device:** the chosen colors are the day side, the night side is derived from them. Text, lines,
  areas and fields are u2's color steps, so they fit any color; without a chosen background the page is step 0. A background
  that is dark already makes a dark page.
- **Contrast:** delicate, medium or strong: how far these steps reach toward white and black. The chosen colors stay. A
  device that asks for more contrast gets the strong one.
- **Font:** pairs that go together, or any Google font for headings and for text ([pub/fonts.json](pub/fonts.json), as
  packaged by Fontsource), their size and weight, and an accent for headings. Visitors get the fonts from this site, through
  `uncdn`; only the open setup bar asks the CDN. *Standard* is the identity's font, else the device's.
- **Background:** a gradient or a pattern behind the page ([pub/backs.js](pub/backs.js)). In the bar one takes the place of the
  other, beside it any number go together, in three strengths and, for patterns, three sizes.
- **Header and footer:** the navigation at the top, centered, at the side, floating or behind a menu button, and it may stay
  in view. Where the list does not fit, `u2-responsive` turns it into the menu button. An optional button beside it is a text
  on the page. Logo with or without the name, the mark of the current page, line, color, shadow and frosted glass for both.
- **Opening:** the ground of the first section, where it holds the page's title; it may fill the screen.
- **Content:** width (u2's `--width`), alignment, spacing, how sections are told apart, whether they appear softly.
- **Shapes:** corners, entries of a list as cards, how pictures are framed.
- **Buttons and fields:** filled or outlined buttons, fields with a frame, a line or a tint, and their size. How wide a field is, is up to its module.
- **Undo** takes back every change, step by step, until the bar is closed.
- **Surprise me:** a design by chance, of what goes together (`chance` in [pub/design.js](pub/design.js)); a logo keeps its colors.
- **From a text:** `designFor(app, text)` ([mod.ts](mod.ts)) gives the site the likeliest design for a description, such as
  its title, without the bar. The same questions as for a wish; what the model is not sure of stays.

## How it works

One [template](template.html) for every look. Each choice is a data attribute on `#container`, the rest is
[CSS](pub/main.css), which is why a click needs no request. The CSS sets u2's variables where there is one (`--gap`,
`--radius`, `--shadow-*`, `--control-*`, `--line-width`), so u2's own components follow; names of its own never reuse one of u2's. The bar is part of the CMS's own
interface (`cms.panelRoot`), so it looks like the chosen CMS theme and the design it changes does not reach it.
[pub/design.js](pub/design.js) lists the choices (one of each in `CHOICES`, any number together in `MANY`) for server
and browser; a new one needs an entry there, its labels in [pub/setup.js](pub/setup.js) and its CSS.

The choices are the setting `design` of the global layout page: one design for all pages with this layout. Who may
write that page may design. `template.html` and `main.css` can be replaced by the site's own copies (*For developers* in
the bar, with [fileEditor](../fileEditor/): the CSS for who may design, the template, which may hold scripts, for ADMIN
only); without them the site follows the module.
