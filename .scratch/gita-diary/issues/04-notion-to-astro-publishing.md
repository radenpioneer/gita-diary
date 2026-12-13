# 04: Notion-to-Astro publishing

**What to build:** Generate a private static diary from authorized Notion submissions. Exercise the complete path from a Ready page to a readable entry without enabling public delivery.

**Blocked by:** 01 Private Notion workspace, 02 Static diary prototype

**Status:** implemented-local

**Spec stories:** 15, 16, 27, 32, 33

- [x] Read all pages and native content blocks, validate supported content and metadata, and preserve the complete text and optional title. Unsupported or incomplete content cannot silently disappear.
- [x] Select Ready pages only and retain immutable, trusted published snapshots from a separate local baseline. Drafts, mutable Published page bodies, and private properties stay out of generated output. A demoted Ready page disappears from the next preview.
- [x] Stable Notion page IDs drive URLs; title is optional; Ready previews use an injected private preview time, never a fabricated publication time.
- [x] An incomplete archive read aborts before replacing the local snapshot. Private static builds use unique output paths, so prior output remains available.

## Comments

### Local implementation

- Added an isolated Notion reader using the 2026-03-11 data-source query API. It paginates the data source and each block collection, keeps Ready pages, retains immutable trusted published snapshots from a separate ignored baseline, preserves title and supported native text blocks, and fails on missing/repeated cursors, malformed text, or unsupported blocks.
- The fetch step writes ignored `.local/entries.json` only after a complete successful read. Ready pages absent from the trusted published baseline use an explicitly private preview time. The standalone Astro build has no Cloudflare adapter and writes only under a unique ignored path; the build subprocess receives no Notion credentials.
- Added fake-transport tests using synthetic pages and content. No Notion connection, credential, private source, webhook, or deployment was used. Live read isolation and actual Notion property names remain unverified.
