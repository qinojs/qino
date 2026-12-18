# cms.backend.cms.seo.insights

First-party SEO insights derived directly from Qino's own `log` and `m_error_report` tables — no external APIs or tracking scripts required.

- **Referrers & AI traffic:** External domains grouped into AI (`chatgpt.com`, `perplexity.ai`, `claude.ai`, …), Search, Social and Web.
- **Active backlinks:** Concrete external pages sending real visitors to your site.
- **404 & Redirect candidates:** Automatically hides scanner noise (`/wp-login.php`, `/.env`, `*.php`, …) and distinguishes broken internal links from broken external backlinks.
- **Crawlers & AI bots:** Tracks `Googlebot`, `Bingbot`, `GPTBot`, `OAI-SearchBot`, `ClaudeBot`, `PerplexityBot`, `AhrefsBot`, etc.
- **Landing pages, UTM campaigns & technical errors:** Top entry pages, `utm_*` attribution and non-404 errors.
