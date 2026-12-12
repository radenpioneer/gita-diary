# 04: Notion-to-Astro publishing

**What to build:** Generate a private static diary from authorized Notion submissions. Exercise the complete path from a Ready page to a readable entry without enabling public delivery.

**Blocked by:** 01 Private Notion workspace, 02 Static diary prototype

**Status:** ready-for-agent

**Spec stories:** 15, 16, 27, 32, 33

- [ ] Read all pages and native content blocks, validate supported content and metadata, and preserve the complete text and optional title. Unsupported or incomplete content cannot silently disappear.
- [ ] Select authorized versions and retain existing published entries. Drafts, unauthorized edits, private properties, and pilot records outside the test area stay out of generated output.
- [ ] Two same-day submissions get distinct stable URLs. Repeated builds and title changes preserve identity. Use controlled publication times in tests and display dates in WIB.
- [ ] An incomplete archive read aborts the build. Confirm the prior output remains usable without Notion and no content snapshot or credential enters Git.
