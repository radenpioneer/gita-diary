# 01: Private Notion workspace

**What to build:** Give Gita a private workspace for writing submissions and keeping personal notes. Use an isolated test area to verify permissions before any live publishing connection.

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

**Spec stories:** 10, 13, 14, 15, 16, 22

- [ ] Keep submissions, private notes, Site Settings, and private analytics separate. Production access excludes pilot records.
- [ ] Gita can create a native page body with or without a title, read it back, leave it in Draft, and explicitly mark it Ready.
- [ ] Support stable submission identity, revision references, all six statuses, validation feedback, public URL, and publication time.
- [ ] Gita can create, organize, edit, and delete private notes. A submission can proceed without a note.
- [ ] Verify the publisher can read only submissions and Site Settings and can write only permitted feedback and analytics through its integration. Check denied access to private notes, personality, and memories using disposable data. Document any permission limitations.
