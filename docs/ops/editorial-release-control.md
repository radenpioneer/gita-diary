# Private editorial release control

The editorial decision is made here, not by changing a Notion status.
Approval binds an exact content version and immutable bundle digest.
The same control revokes that approval and activates a matching bundle.
A visible state includes the current active bundle and the pending approval.
One durable journal slot holds both the activation and its receipt.
If revocation commits first, an old publisher cannot activate the bundle;
if activation commits first, use withdrawal rather than claiming cancellation.

`publisher/release-control.mjs` implements a bounded append-only protocol of
create-if-absent slots. Every command includes the expected generation and a
unique retry key. A conflicting retry cannot stand in for another command,
and a lost confirmation is recovered by reading the durable record before
writing again. Store reads must be strongly consistent; errors must not be
translated into missing objects. Corrupt or unavailable state fails closed.
Storage credentials and all role checks must stay outside the module.

`scripts/rehearse-release-control.mjs` is a synthetic-only local CLI. Run
`node --test scripts/test-release-control.mjs` to exercise the state machine.
The matching Cloudflare rehearsal is isolated under the existing private R2
bucket's synthetic namespace and never changes Worker traffic.

The blog is not wired to this yet. Production still requires a private
authorized source-to-bundle handoff, an operator/automation entry point
with role separation, and a live reader that consumes exactly the committed
bundle without leaking stale cached pages. The proof is bounded to one stream
of up to 512 events; safe checkpointing and retention need a separate design.
No public changes should be enabled just to test the control.

### Verified read path

`packDiaryRelease` accepts only an isolated, already privacy-validated static
Astro build. It produces a content-addressed manifest and separate immutable
objects. The fetch handler does not accept artifact keys from visitors:
it reads the committed digest from the same release control, verifies the
manifest and route bytes against SHA-256, and serves only allowlisted routes.
Requests use the release observed at the start of serving; a later request
does not reuse an earlier response (`Cache-Control: no-store`). Missing or
corrupt required objects produce 503, never a fallback that could resurrect
a withdrawn page. A failed *candidate* build leaves the committed release
alone. A Notion outage is not on the read path.

The shared-authority rehearsal now also drives this handler against real R2
objects using synthetic input. The production Worker still serves its existing
approved static assets. Before cutover, verify the deployed reader in a private
Worker, adopt the exact current production baseline, provide authenticated
operator-only handoff through the existing private editorial connection, and
define a safe journal rollover. Do not switch the public route to an empty
or synthetic release. A request already in flight may finish on its earlier
release, and previously downloaded copies cannot be recalled.

### Private staging and recovery

The private handoff consumes only a validated and packaged public snapshot
and an exact already-approved activation command. It reads no drafts or
source documents. It writes only objects referenced by the approved
manifest, with create-if-absent semantics, verifies every stored byte,
then submits the activation with the original generation to the same
control. If revocation committed while the bundle was staged, activation
still loses. A retry after commit can recover the original receipt without
the source snapshot or a repeated object write. Keep active, pending, and
in-flight staged objects out of storage lifecycle deletion until a safe
retention procedure is in place.

This is a private backend capability, not an authenticated transport from
Notion. It must not be driven from public GitHub comments, issues, workflow
inputs, or any other channel visible to blog visitors.

### Binding-only staging reader

`publisher/private-r2-reader-worker.mjs` adapts a Workers R2 binding to the
verified reader. It cannot approve, revoke, activate, stage objects or access
Notion. It accepts one isolated `diary/private-reader/<name>/` prefix with
`journal/<slot>.json` and `objects/<sha256>` under it. Its baseline is an
explicit SHA-256 bundle digest. A malformed record, provider error or missing
committed bundle fails closed. No route or deployment configuration is enabled.

For a deployed rehearsal, mount it as a service binding on a disposable Worker
without a route, workers.dev, or preview URLs. Provide only a synthetic
baseline and synthetic journal in the isolated prefix. Check baseline, pending
approval, activation, revocation, recovery, and readback in that environment
before considering any production route. A binding-only reader is not itself
an authenticated source-to-publisher handoff or a production cutover.
