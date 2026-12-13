# Shared release decision rehearsal

An earlier private Cloudflare Worker test found that direct traffic switching
does not know whether Notion approval was revoked after the final source read.
This prototype moves the decision for **one already-authorized** content
snapshot into a single create-only record. Activation and revocation compete
for that record. The record also carries the original publication receipt.
A serving adapter must select immutable artifacts from the committed state
and must not fall back to a candidate on read failure. The existing public
Worker and editorial source are not wired to this prototype.

If revocation commits first, a stale activation cannot replace it. If
activation commits first, publication has happened: a later revocation is
reported as too late and requires the withdrawal flow, not a pretend cancellation.
The decision only controls actions acknowledged by the same release authority.
An ordinary Notion edit is asynchronous and does **not** become an immediate
revocation under this design. Production still needs an authenticated editorial
operation, a private approved-content handoff, multi-generation archive state,
and a serving adapter with a tested cache policy and rollback. Do not connect
real drafts or turn on unattended publishing based on this rehearsal.

Run `node --test scripts/test-release-decision.mjs`. The manual private rehearsal
can run the same decision code on the existing private R2 bucket under an
isolated synthetic prefix. It deletes and checks all test keys after the run.

