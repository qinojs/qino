# cms.layout.wp.1

A WordPress-familiar frontend layout for Qino — modelled after the common structure of Astra, GeneratePress, Kadence, and Twenty Twenty-Five, built strictly on Qino's native primitives (`templateParser`, `identity`, `u2`, `cms.cont.nav`, shared layout slots, and `settingsSchema`).

Not enabled by default in `starter.wp`; add it from `wp/store.json` when migrating WordPress sites.

## Shared slots

| Slot | Owner | Initial module | Role |
|---|---|---|---|
| `nav` | Global layout page | `cms.cont.nav` | Primary navigation (multi-level dropdowns, keyboard/touch toggles, mobile popover drawer) |
| `lang` | Global layout page | `cms.cont.lang.choose` | Language switcher (hidden on single-language sites) |
| `main` | Current page | `cms.cont.flexible` | Main content area (starts with Section + editable `h1` on new pages) |
| `sidebar` | Global layout page | `cms.cont.flexible` | Optional shared sidebar (`none`, `left`, or `right`; overridable per page) |
| `foot` | Global layout page | `cms.cont.flexible` | Multi-column responsive footer area (auto-fit or fixed 1–4 columns) |
| `foot_bar` | Global layout page | `cms-text` | Optional editable footer bar content alongside the automatic copyright line |

## Design values

Colors, typography, max width, and border radius come from `identity` and `wp.customizer` (u2 tokens `--color`, `--accent`, `--color-bg`, `--color-text`, `--font-1`, `--radius`, `--width`). This layout introduces no duplicate styling system and never loads fonts from external servers.

Only structural layout settings live on the layout page (and per-page overrides for `container` and `sidebar`):

- `container`: `normal` (default `75rem`), `narrow` (`48rem`), or `full` (`100%`)
- `sidebar`: `none` (default), `left`, or `right`
- `stickyHeader`: keep header fixed at top while scrolling
- `showTagline`: display `identity.description` below the site name
- `footerColumns`: `auto` (default) or `1`–`4`
- `u2Version`: pinned u2 release (`1.6.0`) or `qino`

When `sidebar` is `none`, Gutenberg `.alignwide` and `.alignfull` blocks break out of the text container cleanly using container-query units (`cqi`).

## Design import from an old WordPress site

`detect.ts` (exported via `mod.ts` and wired into `cms.backend.config.wp_customizer`) extracts colors, safe local font stack, container width, sidebar/container mode, and logo URL from either:

- an uploaded Astra Customizer JSON export or WordPress `theme.json`, or
- an operator-supplied homepage URL fetched via Qino's SSRF-protected `safeFetch`.

## Site files & File API

Like `cms.layout.standard.2`, the first render in edit mode creates editable site copies in `data/cms.layout.wp.1/` (`template.html` and `pub/main.css`), also accessible to layout `ADMIN`s via:

```
/cms.layout.wp.1/node/:node/codefiles/html
/cms.layout.wp.1/node/:node/codefiles/css
```
