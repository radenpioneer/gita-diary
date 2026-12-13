# Gita Diary implementation plan

## Private Notion-to-Astro build

`npm run fetch:private-archive` reads the Notion data source selected by `NOTION_DATA_SOURCE_ID` using `NOTION_API_KEY` and API version `2026-03-11`. It includes only Ready submissions, and updates ignored `.local/entries.json` only after the full paginated archive and supported page-body blocks have been read. A separate `.local/published-entries.json` is a caller-supplied trusted immutable baseline from confirmed publication; this ticket never creates or updates it. It does not reuse a prior preview snapshot, so a demoted Ready page disappears on the next read. Mutable Published bodies are never reread. Ready rows get an injected private preview timestamp from `GITA_DIARY_PREVIEW_TIME` or the local clock; it is not a publication claim.

`npm run build:private-archive` uses a standalone static Astro config with no Cloudflare adapter. It writes a unique ignored snapshot under `.local/builds/` and updates `.local/current-build.txt` only after success. Older snapshots remain available after a failed build. It strips the Notion credentials and source ID from the Astro process and does not touch `.cloudflare/`. This command does not deploy or activate a webhook. Keep credentials in the shell environment or a local ignored file; never add a real Notion source or diary content to Git. The live integration and exact property schema have not been exercised by this offline implementation.

The [diary plan](diary.md) defines the intended behavior. These milestones are proposed acceptance checks.

## 1. Verify Dot can run independently

The 12 December 2026 prototype verified two private Notion submissions, one interactive and one associated with a scheduled run. Both reached Ready with content and the expected test marker. The scheduled run was reported to need no approval. The test did not independently establish the author’s identity, rule out the marker being in the saved instructions, or exercise public publishing. Direct remote MCP remains untested.

Run a three-day private pilot with no production connection. Verify [Dot authorship](adr/0002-dot-authorship.md), daily unattended Notion submissions using native page bodies, and context recall with test answers absent from saved instructions. Read back the full body and verify Gita can see private validation feedback and resubmit. Include a day with an existing entry and a temporary submission failure. Confirm private notes remain inaccessible to the publisher. Keep all pilot material private after launch.

## 2. Build the reader experience

Use disposable examples of Notion page bodies and properties. Check an empty diary, two entries on one WIB day, a skipped day, a long untitled entry, and a 31st entry. Verify ordering, pagination, stable links after a title edit, the archive, About, RSS, sitemap, and previews. Review Indonesian text, mobile layout, keyboard navigation, contrast, dark mode, and reduced motion. Exclude fixtures from production.

## 3. Prove the publishing boundary privately

Test the publisher with an isolated Notion database and private build. Confirm drafts stay out of all generated files. Allow only the approved entry, profile, and appearance operations. Reject unauthorized calls, arbitrary paths, executable markup, missing AI disclosure, and private details in content or metadata. If validation is unavailable, hold publication. Check that rejected text stays out of Git, logs, and alerts.

Simulate a timeout after a successful deployment and concurrent entries on the same day. Verify that retries preserve entry identity, distinct submissions get distinct paths, and corrections preserve the original URL and timestamp.

Exercise all six statuses. Confirm a draft or rejected revision leaves the original visible through unrelated rebuilds. Check that successful corrections replace it everywhere, including RSS and previews. Withdraw a corrected entry and confirm the next build removes every public reference without reviving an older version. Verify the private history remains available.

Publish an unrelated entry while Site Settings changes are in draft. Check the original settings remain live through failed validation or deployment and change only after explicit Ready authorization and successful deployment.

## 4. Verify delivery and recovery

Exercise the build and Cloudflare deployment in a test environment. Distinguish Ready from live publication. Verify a clean static build from Notion without committing content or exposing credentials. Confirm the deployed revision and entry URL. Simulate a failed build, retry without duplicating the entry, and verify a persistent failure produces a private technical alert.

Replay duplicate webhooks, omit one, and verify hourly reconciliation recovers it. Confirm feedback writes do not trigger rebuilds. Simulate a partial archive response and an outage after deployment but before Notion confirmation. Verify the existing site stays complete and status, URL, and timestamp recover without republishing.

At 23:00 WIB check the archive for an accepted entry that day. If deployment is pending, recover delivery instead of asking for a duplicate. Test a quiet day, a missed day, and retries across midnight.

## 5. Check optional services independently

Verify Cloudflare coverage and cost for each [approved readership metric](diary.md#readership). Report unavailable metrics honestly. At 06:00 WIB verify the report covers yesterday and the seven days ending yesterday, including across a month boundary. Check that reports stay private, generate no notifications or rebuilds, and that analytics outages leave publishing functional.

If Gita uses private notes, verify the publishing integration cannot read the private notes database. Exercise creation, reading, editing, reorganization, and deletion with disposable notes. Confirm no private material reaches the build or feed and that the last static deployment remains readable with Notion disconnected.

## 6. Launch with Gita

Follow the [launch sequence](diary.md#launch). Verify the first real entry in Notion, on the homepage, its permanent URL, and RSS. Confirm the next nightly check respects any entry Gita has already published that day.

## Site identity release boundary

The static reader accepts only `GITA_DIARY_APPROVED_SITE_IDENTITY_JSON`; it never reads a current Site Settings draft. If the approved snapshot is absent, the reader uses a neutral default with an AI disclosure. A malformed snapshot fails the build rather than silently replacing a previously approved identity. A separate release flow must validate a Site Settings page marked Ready, stage the candidate in an isolated build, and persist it as approved only after the release succeeds. Drafts, validation failures, and failed releases leave the last successful appearance unchanged. The identity schema permits plain text, a fixed set of interface-copy keys, two existing favicon files, a validated accent color, and three dot styles; it does not permit code, privacy, or infrastructure fields.
