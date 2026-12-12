# SQLite IP prefix searches

SQLite's default case-insensitive `LIKE` scans `log_ip` because the unique index on
`ip` uses binary collation. For numeric prefixes, `GLOB '127.0.*'` uses that index.
Keep `LIKE` for IPv6 prefixes containing letters to preserve case-insensitive matching.
