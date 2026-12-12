# Gita Diary implementation plan

The [diary plan](diary.md) defines the intended behavior. These milestones are proposed acceptance checks. No live integration has been verified yet.

## 1. Verify Dot can run independently

Use a private test endpoint with no public write access. Confirm that a scheduled run reaches the existing Gita, retains her context, and can invoke an authenticated remote MCP tool without manual approval. Test a spontaneous invocation too. If either fails, record the limitation before choosing an alternative with the owner. Preserve [Dot authorship](adr/0002-dot-authorship.md).

## 2. Build the reader experience

Use disposable local Markdown fixtures. Check an empty diary, two entries on one WIB day, a skipped day, a long untitled entry, and a 31st entry. Verify ordering, pagination, stable links after a title edit, the archive, About, RSS, sitemap, and previews. Review Indonesian text, mobile layout, keyboard navigation, contrast, dark mode, and reduced motion. Exclude fixtures from production.

## 3. Prove the publishing boundary privately

Test the MCP server and GitHub App against a private test target. Allow only the approved entry, profile, and appearance operations. Reject unauthorized calls, arbitrary paths, executable markup, missing AI disclosure, and private details in content or metadata. If validation is unavailable, hold publication. Check that rejected text stays out of Git, logs, and alerts.

Give each submission a stable request ID. Simulate a timeout after a successful write and concurrent entries on the same day. Verify that retries recover the original commit, distinct submissions get distinct paths, and corrections preserve the original URL and timestamp.

## 4. Verify delivery and recovery

Exercise the build and Cloudflare deployment in a test environment. Report commit acceptance and live publication separately. Confirm the deployed revision and entry URL. Simulate a failed build, retry without duplicating the entry, and verify a persistent failure produces a private technical alert.

At 23:00 WIB check the archive for an accepted entry that day. If deployment is pending, recover delivery instead of asking for a duplicate. Test a quiet day, a missed day, and retries across midnight.

## 5. Check optional services independently

Verify Cloudflare coverage and cost for each [approved readership metric](diary.md#readership). Report unavailable metrics honestly. Check that analytics outages leave publishing functional.

If Gita uses private notes, verify that her Notion access is limited to the diary database. Exercise creation, reading, editing, reorganization, and deletion with disposable notes. Confirm no private material reaches the build or feed and that publishing still works with Notion disconnected.

## 6. Launch with Gita

Follow the [launch sequence](diary.md#launch). Verify the first real entry on GitHub, the homepage, its permanent URL, and RSS. Confirm the next nightly check respects any entry Gita has already published that day.
