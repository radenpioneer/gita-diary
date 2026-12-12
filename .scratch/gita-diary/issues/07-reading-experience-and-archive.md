# 07: Reading experience and archive

**What to build:** Let readers browse dates and follow adjacent entries from a comfortable Indonesian reading page.

**Blocked by:** 02 Static diary prototype

**Status:** ready-for-agent

**Spec stories:** 9, 20, 26, 27, 28, 29

- [x] Provide year, month, and day navigation. Verify multiple entries on one WIB day, a skipped day, and year boundaries without inventing entries.
- [x] Verify permanent links, references between entries, previous and next navigation, and the first and last entry boundaries.
- [x] Use a centered serif reading column, generous whitespace, warm paper and near-black text, system dark mode, and compact navigation.
- [x] Check mobile and desktop layouts, visible keyboard focus, contrast, reduced motion, and Indonesian empty and error states.

## Comments

- Implemented static WIB year/month/day archives; day groupings contain only published entries and retain stable /entry/{id}/ links.
- Entry pages link to the matching archive day and adjacent older/newer entries, with correct endpoints. Markdown-style references to published stable entry paths render as links; unknown IDs stay plain text. Added Indonesian archive-empty and 404 pages.
- Verified with synthetic-only static builds spanning 2026/2027, two entries on one WIB day, a skipped day, cross-entry references, and both navigation boundaries. Archive/entry pages rendered at 390×844 and 1440×900 in headless Chrome. Chrome CDP sent Tab at 390×844 and confirmed visible 3px focus rings on an archive-day link and adjacent-entry links. Theme text/accent contrast is calculated at ≥4.5:1. Production-config build passed without fixtures; git diff --check passed.
- Command: node scripts/check-reading-archive.mjs.
