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

