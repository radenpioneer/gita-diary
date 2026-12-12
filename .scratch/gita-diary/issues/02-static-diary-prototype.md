# 02: Static diary prototype

**What to build:** Replace the starter page with a minimal static Astro diary that readers can browse using disposable examples. Establish a repeatable build and browser check for subsequent work.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 15, 23, 27, 28, 33

- [ ] An empty build displays an Indonesian empty state without seeded posts.
- [ ] A temporary titled entry and a one-sentence untitled entry each open from the index at distinct permanent addresses independent of their titles.
- [ ] Serve the generated pages with no live Notion connection or credentials. Verify readable content and working links on mobile and desktop.
- [ ] Keep sample writing, exports, secrets, and generated output out of Git and production. Document how to repeat the checks.

## Comments

- Replaced the starter screen with an Indonesian empty archive and static reader pages keyed by opaque IDs, not titles. Untitled links use a shortened opening sentence without adding a title to the entry.
- Local fixture loading is isolated in a test-only Astro config; production builds always emit the empty archive. No Notion client or credentials are required. Fixture data and generated assets are gitignored, and the test refuses existing fixture/Cloudflare state before creating its own disposable files.
- Evidence: `npm ci`; `npm run test:reader` passed with disposable synthetic entries; `git diff --check` clean. The test verifies the empty build, two distinct permanent paths (including after a title edit), page contents, WIB date, served index/detail links, viewport metadata and responsive/reduced-motion styles. Headless Chrome index and entry pages were visually checked at 390×844 and 1440×900; temporary captures were deleted.
