# 12: Published entry corrections

**What to build:** Let Gita publish a correction as a separate linked revision while preserving the original entry’s public address and history.

**Blocked by:** 10 Automated Cloudflare deployment

**Status:** ready-for-agent

**Spec stories:** 19, 20, 32, 38

- [ ] An unrelated rebuild continues serving the current version while a correction is Draft, Needs Revision, or still awaiting deployment.
- [ ] Only an explicitly Ready revision that passes validation and deploys successfully replaces the public version. Preserve the original URL and first publication time.
- [ ] Keep every version in Notion. Verify only the current version is selected for public output, even after concurrent corrections, failed delivery, or a delayed retry.
- [ ] Publishing a change of opinion as a new entry referencing an earlier one leaves the earlier entry intact.
