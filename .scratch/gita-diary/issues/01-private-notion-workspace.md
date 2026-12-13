# 01: Private Notion workspace

**What to build:** Give Gita a private workspace for writing submissions and keeping personal notes. Use an isolated test area to verify permissions before any live publishing connection.

**Blocked by:** None (can start immediately)

**Status:** isolated pilot checks passed; production not connected

**Spec stories:** 10, 13, 14, 15, 16, 22

- [ ] Keep submissions, private notes, Site Settings, and private analytics separate. Production access excludes pilot records.
- [x] Gita can create a native page body with or without a title, read it back, leave it in Draft, and explicitly mark it Ready.
- [x] Support stable submission identity, revision references, all six statuses, validation feedback, public URL, and publication time.
- [x] Gita can create, organize, edit, and delete private notes. A submission can proceed without a note.
- [ ] Verify the publisher can read only submissions and Site Settings and can write only permitted feedback and analytics through its integration. Check denied access to private notes, personality, and memories using disposable data. Document any permission limitations.

## Comments

### Implementation evidence (2026-12-13 WIB)

- [x] Verified a private pilot parent and four separate databases for submissions, notes, site settings, and analytics. No production connection or grant was added.
- [x] Verified creation and full native-body readback for titled and untitled Draft fixtures. Explicitly changed the titled fixture to Ready, verified it, and then withdrew that fixture. Neither fixture remains Ready.
- [x] Verified the six submission status options, validation feedback, public URL, publication time, and a same-source revision relation. The original Notion page ID remained stable across status changes; the revision points to that identity. The native page body stays outside the properties.
- [x] Verified private note creation, readback, metadata edit, and Trash with a disposable fixture. After explicit approval, readback confirmed it was deleted. A submission without a note also passed.
- [x] Verified isolated publisher read access and tested the separate write connections on disposable data. The owner’s general writing connector was used only for independent readback, not to prove publisher access.
- Notion connection capabilities are not a substitute for a publisher field allowlist. Test feedback/analytics writes and rejected editorial changes through the publisher boundary with the pilot identity, not with the writer connector. Keep all operational references and secrets outside Git. See [Notion connection capabilities](https://developers.notion.com/reference/capabilities).

This is workspace and boundary evidence only, not evidence of unattended writing or successful production publishing.

### Pilot read-access check (2026-12-13 WIB)

The owner ran a read-only checker using the dedicated pilot integration, not the writer connector. The first test rejected overly broad access. After the owner removed the inherited parent grant and added the two explicit database grants, the integration identified as a bot; submissions and site settings returned HTTP 200, while the parent, disposable private-note page, and private analytics database returned HTTP 404. No real notes or production sources were requested. This is evidence for read isolation only. At this stage the feedback/analytics write allowlist and live write behavior were unverified.

### Isolated write boundary and production limits

Keep the verified reader read-only. The private writing pilot may run with Gita's existing connection and does not prove publisher writes. Do not upgrade the pilot reader or reuse the writer connection as evidence.

[Notion scopes](https://developers.notion.com/reference/capabilities) apply to content operations and shared resources (including their children), not individual properties. [Update page](https://developers.notion.com/reference/patch-page) is broader than a feedback field. A field allowlist must be enforced by the application, not attributed to Notion. If Notion itself must deny edits to editorial fields, keep submissions and settings read-only for the publisher; use a separate feedback inbox instead of giving the publisher Update on submissions. That would change the ticket contract and needs agreement first.

Acceptance matrix for isolated tests and later production validation:

| Boundary | Disposable test | Pass condition |
| --- | --- | --- |
| Reader token | Read submissions and settings; read parent, private note, synthetic personality/memory pages, and analytics; submit a valid update against a shared disposable submission | Only the first two reads succeed. The write returns an explicit permission denial and independent readback confirms no change. |
| Feedback writer | Use a separate connection shared only with a dedicated synthetic submissions source; invoke the publisher feedback operation on one seeded row | Feedback persists and is read back privately. Reject mixed allowed/disallowed fields atomically; no write occurs for body, author-controlled status, title, revision link, settings, or unlisted targets. |
| Analytics writer | Use a distinct connection shared only with a synthetic analytics source; update a pre-created report row with aggregate results | Independent readback matches expected aggregates; submissions, settings and notes remain inaccessible to this connection. No publish event or article output follows. If report creation is required, assess Insert separately; don't enable it just to update a seeded row. |
| Note lifecycle | Exercise trash only on an explicitly authorized disposable note | Note is read back as trashed; other notes and submissions stay unchanged. Until authorized, record this as unverified. |

For the two writer cases, prove application-level rejections happen **before** an outbound Notion write. Do not present them as restrictions on raw credentials. Reject unknown operations, source IDs and fields by default. Count neither malformed requests nor transient failures as permission evidence; record operation, expected and observed outcome, and redacted status only. Do not record token values, real content, fixture locators, or raw API responses in Git. Remove test grants after verification; do not connect any production data.

### Write boundary implementation (2026-12-13 WIB)

The isolated publisher writer and four transport-level tests are ready. Fake-transport tests verify the exact PATCH fields, separate credentials, denial of mixed or unknown fields before transport, denial of cross-target writes, and error handling. Two synthetic rows exist in separate private test databases. The live checker preflights separate bot identities and cross-scope denials before any write, and verifies only the intended properties persisted. No credentials, fixture locators, or private data are in Git. No production connection or scheduled task changed.

### Live write verification (2026-12-13 WIB)

- The owner ran the checker using two distinct test-only integration identities. Both checks passed. Each identity could read its own seeded row and received HTTP 404 for the other row, the pilot parent, and the four primary pilot databases.
- The actual application boundary wrote feedback while preserving Draft and the title, and wrote aggregate values while preserving the report title. A separate Notion readback confirmed both updates. Rejections of out-of-scope fields before any request were verified in the transport-level tests.
- The initial reader test probed only the shared sources, parent, note fixture and analytics. No live PATCH was attempted with the reader token; no separate personality or memory fixtures were probed. Those are not independently verified. The passed test does not prove a raw write token is restricted by property, nor does it certify production permissions. Keep pilot sources out of production; remove both temporary writer grants and leave the read-only pilot grant intact.
