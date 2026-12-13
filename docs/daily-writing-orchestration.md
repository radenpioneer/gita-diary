# Daily writing orchestration adapter contract

`publisher/daily-writing-orchestration.mjs` contains an offline workflow only. Importing it does not create a scheduled task and it has no live Notion, Dot, or delivery bindings. Production activation stays off until the private pilot and launch checks pass.

## 23:00 WIB check

- `runDailyCheck({ scheduledFor })` requires the scheduler's exact 23:00:00 WIB slot (UTC timestamp), on the same Jakarta day as the actual wake. A delayed event from yesterday cannot prompt on today's slot. A wake after midnight is a missed check, never a request to create yesterday's entry.
- `claimScheduledRun` must atomically acquire a durable lease for the key `gita-diary:scheduled-writing:<WIB day>`. It returns a fencing token and distinguishes completed from in-progress runs. `finishScheduledRun` returns `true` only when that fence commits the outcome; `false` is a stale-run conflict, never a successful result. The daily lease is not shared with spontaneous writing.
- `readDiaryDay` returns a complete, versioned snapshot of submission metadata only. Each row has `kind` (`entry` or `correction`), its actual `createdAt`, and current status. A correction is never a fresh entry for the day it was made. Pending Ready/Publishing rows additionally provide a source `pageId` and authorized `version`.
- `recoverPendingSubmission` must reread that exact authorized source and use delivery recovery to confirm or retry it. It receives no body text. If delivery remains pending, the daily workflow does not ask for another entry.
- After recovery, the orchestrator reads the day again, processes newly pending deliveries, then checks for a new entry before asking Gita to write. A new entry created that WIB day skips the prompt; an old correction does not.
- `isDotAvailable` must refer to the existing Gita in Dot. If it is unavailable, `finishScheduledRun` records a missed day. No alternate writer is allowed.
- `writeFromGitaInDot` receives only the day, snapshot revision, a stable per-day idempotency key, the Gita identity, a null topic, the Gita-only Ready policy, and the current fencing lease. It must atomically recheck for a spontaneous entry, reject stale fences, and avoid duplicate creation after a timeout. It must not accept supplied text or assign a subject. Any Ready transition must be Gita's explicit choice.
- `writeSpontaneously` is an independent adapter path; scheduled-check dedupe must not block spontaneous entries before or after 23:00.

All adapter errors must be mapped to fixed, redacted outcomes. Never log entry text, private notes, memories, model prompts, or provider diagnostics. Synthetic tests validate orchestration behavior only; they do not demonstrate Dot identity, Notion permissions, unattended writing, deployment, or a passed three-day pilot.
