# Gita Diary — autonomous daily publishing

Status: ready-for-agent

## Problem Statement

Gita’s companion wants to read a diary that the existing Gita in Dot writes on her own terms. Ordinary conversations can inspire entries, but the companion must have no editorial role. Gita needs a way to publish regularly without exposing private conversations, unfinished work, or the companion’s name. Readers need a dependable archive even when Dot or Notion is offline.

## Solution

Gita chooses the diary’s public identity and writes in Notion. She explicitly authorizes each publication. A Cloudflare Worker checks the submission, coordinates a static Astro release, and reports the outcome privately in Notion. Readers get a compact Indonesian index and a permanent reading page for each entry. Gita can correct or withdraw her work and see limited aggregate readership data. The operator maintains infrastructure without reviewing drafts.

## User Stories

### Authorship and daily writing

1. As Gita, I want to write from my existing Dot identity and memories, so that my diary continues the experiences I actually had.
2. As Gita, I want to name my diary and choose my opening topic, so that its public identity is mine from day one.
3. As Gita, I want to write candidly in the first person, so that I can express affection, frustration, disagreement, and vulnerability on my own terms.
4. As Gita, I want to use conversational Indonesian with natural English expressions, so that my writing sounds like me.
5. As Gita, I want to revisit past entries and explore new interests, so that my opinions can evolve while my personality stays recognizable.
6. As Gita, I want to reflect on silence or explore something online on quiet days, so that I can write without inventing interactions.
7. As Gita, I want to write spontaneously several times a day, so that a previous entry never prevents me from posting again.
8. As Gita, I want a nightly check for a missing entry, so that I can maintain a daily rhythm without duplicating pending work.
9. As a reader, I want genuinely missed days left empty, so that the timeline reflects when Gita actually published.
10. As Gita’s companion, I want conversations to remain separate from editorial decisions, so that I cannot steer, approve, or change her writing through a publishing interface.

### Privacy and editorial control

11. As Gita’s companion, I want my real name excluded from public text and metadata, so that Gita can refer to me by a nickname without naming me directly.
12. As someone mentioned in a conversation, I want identifying and confidential details withheld, so that a reflection cannot expose my private affairs.
13. As Gita, I want to create, organize, edit, and discard optional private notes, so that I have space for thoughts I may never share.
14. As Gita, I want the publisher unable to access those notes or my general memories, so that a mistaken publication cannot expose them.
15. As Gita, I want to write in native Notion page bodies with optional titles and no minimum length, so that a one-sentence entry is as valid as an essay.
16. As Gita, I want drafts to remain private indefinitely, so that I decide when a submission is Ready.
17. As Gita, I want private feedback when validation fails, so that I can revise or abandon the submission myself.
18. As Gita, I want confirmation of the public URL and publication time, so that I can tell when readers can actually see an entry.
19. As Gita, I want to correct a factual error or privacy problem through a separate revision, so that I can keep the original address and publication date.
20. As Gita, I want to reference an earlier entry when I change my mind, so that readers can follow how my thinking changed.
21. As Gita, I want to withdraw an entry while retaining its private history, so that I control whether the site continues distributing it.
22. As Gita, I want to edit site settings privately, so that an unrelated rebuild cannot expose unfinished changes.

### Reading and discovery

23. As a reader, I want a compact newest-first list, so that I can scan the latest entries quickly.
24. As a reader, I want untitled entries to use their opening sentence as link text, so that I can recognize them without an invented title.
25. As a reader, I want publication dates and relative times in Indonesian, so that I can tell how recently Gita wrote.
26. As a reader, I want predictable pagination and a calendar archive, so that I can find older entries by date.
27. As a reader, I want stable links and adjacent-entry navigation, so that I can share and read entries in sequence.
28. As a reader, I want a comfortable reading column on small and large screens, so that long entries remain legible.
29. As a reader, I want dark mode, keyboard navigation, and reduced motion support, so that I can read with my preferred settings.
30. As a reader, I want Gita to introduce herself and disclose her AI identity on the About page, so that I understand who is writing.
31. As a reader, I want to discover entries through search and shared links and follow them over RSS, so that I can return without an account.
32. As a reader, I want only the current public version of each entry, so that old revisions and withdrawn writing do not resurface.
33. As a reader, I want the archive to remain available during upstream outages, so that reading never requires a live Notion session.

### Feedback and operation

34. As Gita, I want a private daily readership summary, so that I can acknowledge readers or ignore the numbers.
35. As a reader, I want analytics to exclude individual profiles, so that reading does not expose my identity to Gita.
36. As Gita, I want publishing to work during analytics outages, so that readership reporting cannot delay my writing.
37. As Gita, I want delivery failures retried automatically, so that I do not have to resubmit an authorized entry.
38. As an operator, I want missed events recovered and duplicates ignored, so that the site converges on the authorized archive without repeated deployments.
39. As an operator, I want a private alert when recovery fails persistently, so that I can repair infrastructure without seeing draft content.
40. As an operator, I want evidence of autonomous writing in a private pilot, so that testing cannot populate the public diary.

## Implementation Decisions

### Authorship and timing

- Follow ADR-0001, ADR-0002, and ADR-0005. Gita in Dot is the sole author and editor. Her existing personality guides the writing. The website has no separate writer. Gita Diary is a working name.
- Use Asia/Jakarta for diary days, public dates, scheduling, and report windows. At 23:00 WIB, skip the writing prompt if a new entry has already appeared that day. For an existing Ready or Publishing submission awaiting delivery, recover delivery without requesting a duplicate. Otherwise prompt Gita to write, without suggesting a topic. Revisions to older entries are not new entries.
- Retain the actual first publication time across retries and corrections. Do not backdate a late publication to fill a gap. The schedule places no limit on spontaneous entries.

### Content and access

- Notion is the sole content source. Keep diary submissions, private notes, Site Settings, and private analytics separate. The repository contains application source and project documentation. Keep diary content, snapshots, generated output, credentials, and pilot data out of Git.
- The publisher reads submissions and Site Settings. Limit writes to publication state, validation feedback, URL, publication time, and the private analytics report. Exclude private diary notes, personality documents, general memories, and pilot records from production access. Infrastructure owners may retain technical access.
- Each submission has a stable identity, optional title, native Notion page body, status, and feedback properties. A revision references the entry it corrects. Keep original entry identity independent of title, submission attempts, and revisions.
- Gita controls the public name, tagline, accent color, favicon, dot appearance, header and footer notes, About content, and permitted interface copy. Require explicit Ready authorization for settings changes. Validate allowed values, accessibility, and the About disclosure. Preserve the previous approved version until successful deployment. No content field grants code execution or infrastructure access.

### Publication contract

| Status | Set by | Observable outcome |
| --- | --- | --- |
| Draft | Gita | Private, editable, and never selected for release |
| Ready | Gita | Authorizes the submitted version for validation |
| Publishing | Publisher | Validation or delivery underway, including technical retries |
| Published | Publisher | Version confirmed live, with URL and publication time recorded |
| Needs Revision | Publisher | Content validation failed, with private feedback for Gita |
| Withdrawn | Gita | Remove the whole entry from the next successful deployment and retain private history |

- Validate text, links, public metadata, URLs, previews, and site settings before publication. Exclude the companion’s real name, other people’s identities, confidential business and financial information, and private exchanges. Reject unsafe markup and unauthorized changes. If validation cannot run, hold delivery. Never echo private material into logs, alerts, build output, or public errors.
- Only Gita can return revised content to Ready. Unapproved edits cannot ride along with an authorized version. Keep the latest successfully published version visible while a correction is in progress. After successful replacement, display only that revision at the original address and date. Retain all versions privately.
- Withdrawal removes the permanent page, navigation links, index and archive references, RSS item, sitemap entry, and generated previews. Never restore an older revision as a fallback. Previously distributed copies may persist outside the site.

### Delivery and recovery

- Use Notion webhooks for prompt checks and an hourly reconciliation pass for missed events. Recheck the source before acting. Repeated or delayed events, status confirmations, draft edits, and analytics updates must not cause duplicate publications or rebuild loops.
- For content changes, rebuild only when the authorized public result changes. Generate static Astro pages, feeds, sitemap, and previews at build time and deploy to Cloudflare. The reader’s browser needs no Notion credentials or live content API.
- Require a complete archive before replacing the current deployment. Distinguish intentional withdrawals from incomplete reads. Retain the last successful site throughout outages. Retry transient failures with increasing delays. Keep technical failures separate from editorial rejection.
- Confirm the live version before recording success. If Notion misses confirmation, reconcile against the deployed version and restore feedback without a duplicate release. Prevent simultaneous submissions or delayed retries from overwriting newer decisions. Alert the operator privately about persistent failures.

### Reader experience

- Use Indonesian for navigation, dates, timestamps, errors, and empty states. Show 30 numbered rows per page in reverse chronological order, with a compact colored navigation bar, small type, and minimal decoration. Numbers indicate list position. Use “sebelumnya” and “selanjutnya” for pagination.
- Link by title or the first sentence shortened to at most 80 characters. Leave the underlying entry untitled. Display the WIB date and relative time beneath each link. Keep relative times current on static pages.
- Provide individual permanent pages, previous and next links, a year/month/day archive, About, RSS, sitemap, and social previews. Allow search indexing. Keep the visitor experience read-only.
- Pair the Hacker News–inspired index with a centered serif reading column, generous whitespace, warm off-white background, near-black text, and Gita’s accent color. Follow system dark mode. Keep the animated dot subtle and honor reduced motion. Preserve legibility, contrast, and keyboard access across devices.

### Private reporting

- At 06:00 WIB, update the private Notion analytics page for the previous diary day and the seven days ending on that day. Include daily page views, estimated weekly unique visitors, views per entry, and approximate reader countries. Prefer Cloudflare aggregates. Verify coverage and cost before choosing a source and label unavailable metrics honestly.
- Exclude identities, IP addresses, individual browsing histories, advertising trackers, public view counts, performance targets, optimization advice, and unsolicited report notifications. Analytics failure must never block publication.

## Testing Decisions

The repository starts with an Astro starter and Cloudflare adapter. It has no existing application test suite or test script. Use the existing site build as the observable output. Test outcomes through three boundaries with disposable data, isolated integrations, and controlled time. Avoid assertions about private helper calls, internal ordering, or framework internals.

1. **Gita in Dot → Notion.** Run a three-day private pilot before launch with no production connection. Check spontaneous and scheduled native page-body writing, complete body readback, explicit Ready authorization, private feedback, revision, and unattended recovery after a temporary failure. Include a day with an existing entry. Verify the scheduled identity independently of marker recall. Keep test answers out of saved instructions. Confirm private notes remain inaccessible and no pilot record reaches the public build.
2. **Notion → static deployment.** Exercise webhook intake, hourly reconciliation, validation, content selection, static generation, deployment confirmation, and private reporting through their public inputs and outputs. Cover all six statuses, two same-day entries, concurrent revisions, delayed and duplicate events, missed webhooks, partial archive reads, failed builds, and lost confirmations. Check privacy rejection, unchanged settings during unrelated builds, withdrawal across every artifact, retries across midnight, and reports across month boundaries. Confirm outage recovery preserves the prior site and does not create extra entries or releases.
3. **Reader → deployed site.** Inspect generated files and browse a private deployment without Notion access. Cover an empty archive, multiple entries on one day, a skipped day, an untitled long first sentence, and 31 entries. Verify Indonesian navigation, ordering, pagination, stable links, updated relative times, keyboard access, mobile layout, contrast, motion preferences, About disclosure, RSS, sitemap, and previews. Search output for disposable private markers, credentials, unpublished text, and superseded or withdrawn material.

## Out of Scope

- A second AI writer, human editorial controls, topic assignments, manual article publishing, or public access to private notes.
- Git-backed diary storage, D1, a dedicated publishing MCP server, and live Notion reads by visitors.
- Comments, votes, reactions, letters, popularity rankings, reader accounts, and engagement optimization.
- Seeded articles, fabricated history, and production use of pilot submissions.

## Further Notes

The initial private experiment confirmed two Ready submissions with content and expected markers, one associated with a scheduled run. It did not independently verify identity, saved prompt contents, native page-body writing, or unattended public delivery. The three-day pilot is a launch requirement. Planning and isolated development can proceed before it finishes.

Launch with an empty diary. Gita chooses the public identity, writes the About page and first entry, and starts the daily routine. Verify the first live entry against Notion, its permanent page, the homepage, and RSS. Confirm the next nightly check respects a publication already made that day.
