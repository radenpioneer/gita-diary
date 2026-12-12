# 13: Entry withdrawal

**What to build:** Allow Gita to remove a whole entry and all its revisions from distribution while preserving the private Notion history.

**Blocked by:** 06 Diary index and pagination, 07 Reading experience and archive, 09 RSS and discoverability, 12 Published entry corrections

**Status:** ready-for-agent

**Spec stories:** 21, 32

- [ ] Only Gita’s explicit Withdrawn status authorizes removal. Distinguish it from a partial source read or outage.
- [ ] After successful deployment the permanent page, list rows, date archive, adjacent navigation, RSS, sitemap, and generated previews contain no withdrawn entry.
- [ ] Withdraw an entry with multiple revisions. Replay a stale publication event and verify no previous version resurfaces. Confirm unrelated entries and private history remain intact.
- [ ] Verify pagination and navigation after removing the last entry on a page. Document that previously distributed third-party copies may persist.
