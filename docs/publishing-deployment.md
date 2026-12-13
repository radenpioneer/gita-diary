# Private publication workflow (ticket 10)

`publisher/cloudflare-deployment.mjs` is an adapter-driven orchestration core. It is deliberately not mounted on a route and has no live Notion, Cloudflare, or storage bindings. Tests use invented IDs, names, text, hashes, versions, URLs, and secrets only. No production secret, webhook subscription, deployment, database, or schema is configured here.

## Flow and adapter boundary

1. Accept POST only, cap the raw request body, and verify `X-Notion-Signature` over the exact raw bytes before parsing. Missing or malformed signatures fail closed.
2. Parse only supported page events and use the page ID only as a lookup hint. Re-read the current page and native body from the dedicated submissions source; webhook content is never publish content.
3. Require the latest fetched version to equal the version explicitly authorized Ready. Acquire an atomic storage lease keyed by page and version so duplicate deliveries do not run concurrent releases. Conditional status updates must compare the expected version.
4. Mark the version Publishing, run `prepareRelease`, and permit the build adapter to receive only the privacy-gated projection. On a privacy finding, write fixed, redacted feedback privately and stop. Adapter errors return a content-free retry outcome.
5. Build a complete immutable release from the authorized projection plus the previous published archive. Include a release manifest containing the immutable release ID, content hash, and a permalink inventory. Do not write source files or repository history.
6. Deploy via a Cloudflare versioned deployment. The adapter must leave the existing production deployment active unless the new complete version is successfully deployed. After deploy, read the active provider deployment and fetch/verify the release manifest and requested permanent entry URL. The workflow requires a matching deployment ID/version, content hash, URL, and provider-observed publication timestamp before recording Published.
7. Write Published with a version-conditional Notion update. If that write fails, retry by comparing the current authorized content hash with the active deployment and restore confirmation without another build. Always release the storage lease; lease expiry is the recovery path if the process stops.

The injected adapters are intentional: this ticket proves the security and state-transition contract with synthetic inputs, not production access or account configuration. The future Notion adapter must be scoped to submissions and approved Site Settings only. It must return a current source version and a separately persisted authorization version; the latter may only advance on a fresh explicit Ready action, never as a side effect of body/property edits or publisher feedback. If the current Notion setup cannot supply that distinction, keep this workflow disabled until a separately approved version-token design exists. The storage adapter must provide atomic acquire/release with an expiry. The build adapter must consume only validated public content and retain the prior approved archive. The Cloudflare adapter must publish immutable version metadata and independently inspect the active deployment and public entry route. Do not implement a verifier that merely echoes the expected hash/version supplied by this workflow.

## Limits and operational notes

Privacy scans are heuristic and cannot guarantee anonymity; the existing release gate documents this. A technical outage must return retry, not Needs Revision. The last known-good deployment remains readable while a build or upload fails. A Cloudflare Workers deployment can take time to reach all edge locations, so provider deployment state plus a version/hash check at the permanent URL is the confirmation boundary; do not describe it as globally propagated instantly.

No periodic reconciler, scheduled task, live webhook, production activation, API token, D1/database, or publishing route is introduced by this ticket. Those require separate setup and verification.

## Primary references

- Notion's official JavaScript SDK documents `verifyWebhookSignature`, the exact raw-body requirement, `X-Notion-Signature: sha256=<hex>`, and Web Crypto usage: [notion-sdk-js README](https://github.com/makenotion/notion-sdk-js#verifying-webhook-signatures).
- Cloudflare documents Worker versions and deployments, including that upload creates a version and deployment selects traffic: [Versions & deployments](https://developers.cloudflare.com/workers/versions-and-deployments/).
- Cloudflare notes that a deployment change can take time to reach every edge location: [Rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/).
