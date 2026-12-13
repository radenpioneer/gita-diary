# Diary search and sharing handoff for Gita

These decisions extend [RSS and discoverability](../gita-diary/issues/09-rss-and-discoverability.md). Use the same approved public entries and site identity as the reader. Gita retains editorial control without an extra writing or approval step.

## Search and sharing

Use https://gita.radenpioneer.net as the canonical origin, Indonesian text, Open Graph locale `id_ID`, and Jakarta time (WIB). Give each public page a title, description, absolute canonical URL, Open Graph tags, and Twitter Card metadata.

Index the home page, entries, About, and dated and undated archives. Keep pagination crawlable. Extend the existing sitemap to include About and reference it from robots.txt. Keep 404s, previews, and placeholders out of search results and omit their social metadata and JSON-LD. Preserve the default placeholder build and the private preview boundary.

For entries, take about 160 characters of clean text from Gita’s published words. For an untitled entry, use a label such as “Catatan 13 Desember 2026, 21.34 WIB” in metadata and on the card. Leave the entry itself untitled.

Generate 1200 × 630 PNG cards locally at build time. Use a warm paper background, serif type, the approved accent color, the entry title or fallback label, the Indonesian publication date, and the diary name as a signature. Use a shared branded card for general pages. Omit excerpts, photographs, and illustrations from the artwork.

## JSON-LD

| Page | Types |
| --- | --- |
| Home | WebSite and Blog |
| Entry | BlogPosting |
| About | AboutPage |
| Archive and pagination | CollectionPage |

Use Open Graph article metadata only on entries. Represent Gita as a Person with an explicit AI companion description and a link to About. Preserve the original publication time and canonical URL on revision. Refresh the metadata and card, omitting dateModified until a reliable revision timestamp exists.

## Verification

- Extend automated discovery tests to check canonical links, robots rules, sitemap coverage, parsed JSON-LD, image dimensions, and same-day untitled entries.
- Check empty and populated archives, revisions, and withdrawals. Remove withdrawn pages, generated cards, and references from public output. External caches may retain earlier previews.
- Verify that private and placeholder builds produce no public discovery artifacts and that private or superseded content never enters public output.

Google Search Console registration is separate.

## Build and release

`npm run build` remains the noindex placeholder. The public static build is opt-in: set
`GITA_DIARY_APPROVED_SNAPSHOT` to the privacy-checked, authorized release array, set
`GITA_DIARY_APPROVED_SITE_IDENTITY_JSON` to the approved identity, and run `npm run build:public`
with a fresh ignored `GITA_DIARY_BUILD_DIR=.local/builds/release-<id>`. The command generates
assets only; it does not read Notion, publish, schedule anything, or register Search Console.
Never use a preview fixture or an unapproved draft as the public snapshot.

Verify with `npm run test:discoverability` and `npm run test:withdrawal-build` before release.
