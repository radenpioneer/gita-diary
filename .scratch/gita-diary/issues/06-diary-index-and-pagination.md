# 06: Diary index and pagination

**What to build:** Let readers scan a compact Hacker News-inspired Indonesian index and page through entries in reverse chronological order.

**Blocked by:** 02 Static diary prototype

**Status:** ready-for-agent

**Spec stories:** 23, 24, 25, 26, 29

- [x] Show numbered rows by list position with a compact colored navigation bar. Omit voting, comments, popularity sorting, and view counts.
- [x] Use the optional title or the first sentence capped at 80 characters without altering the entry.
- [x] Show the WIB publication date and current Indonesian relative time even when reading an older static build.
- [x] Test empty, 30-entry and 31-entry builds, same-day ordering, and long untitled entries. Verify sebelumnya and selanjutnya links, boundary states, and keyboard navigation on small screens.

## Comments

- Implemented a compact colored index bar with a home link and `/archive/` discovery link, newest-first pages of 30 entries at `/` and `/page/{n}/`, positional numbering, and boundary-aware Indonesian pagination. Titles and untitled first-sentence labels are capped at 80 characters; entry source text and stable ID links remain unchanged. Publication dates are formatted in WIB, and Indonesian relative times update in the browser so static builds do not freeze the relative time.
- Redacted evidence (synthetic fixtures only; no Notion or personal diary data): `node scripts/check-ticket-06-index.mjs` passed empty, 30-entry, and 31-entry builds, same-day ordering, long title/excerpt behavior, pagination bounds, WIB dates, runtime relative time, and mobile keyboard navigation at 390×844 (Tab reaches the next-page link with visible focus; Enter opens page 2). `npm run build` and `npm run test:reader` passed; the existing reader test rendered at mobile and desktop viewport sizes. No deploy or external publication performed.
