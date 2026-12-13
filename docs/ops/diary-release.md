# Catatan Gita release workflow

The public repository never stores diary content, production snapshots, credentials, or private build artifacts. GitHub Actions uses a read-only repository token. Provider credentials are scoped to the production job, never to the pull-request test job.

## Code release

A push to `main` (or the manual workflow command on `main`) runs offline verification. The hourly schedule can catch a missed or superseded run. Production release is off unless the repository variable `DIARY_CODE_DEPLOY_ENABLED` is exactly `true`. Do not enable it before a private staging test and baseline verification.

Set the GitHub environment `diary-production` to allow only deployments from `main`. Use dedicated credentials, not a personal login or interactive CLI token:
- Variables: `DIARY_CLOUDFLARE_ACCOUNT_ID` and `DIARY_R2_BUCKET`.
- Secrets: `DIARY_CLOUDFLARE_TOKEN` (Workers deployment and readback in the intended account); `DIARY_R2_ACCESS_KEY` and `DIARY_R2_SECRET_KEY` (only the private release-state bucket).
- The workflow also accepts existing GitHub Actions secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_TOKEN`; the environment-scoped Diary settings take precedence. Prefer the environment scope when rotating credentials.
- Run the manual workflow with `cloudflare_check=true` to verify disabled Worker previews and read the active version without R2, a deployment, or reporting any credential values. This does not verify write permission.
- The workflow also accepts `R2_BUCKET` as an Actions variable and `R2_ACCESS_KEY` and `R2_SECRET_KEY` as Actions secrets. Use the manual `r2_check=true` input for a read-only connectivity check; this probes only the release prefix and does not validate write access or public bucket settings.
- Keep all forms of public access off on the R2 bucket. Do not upload the bucket to the Worker or deploy it as assets.
- Bootstrap exactly one manifest at `diary/releases/<active Cloudflare version UUID>.json` after verifying the current hostname, active release, Notion-approved identity, and complete published archive. Its fields are `worker`, `origin`, `version`, `commit`, `identity`, and `entries`. Omit `proof` only for adopting a release from before this workflow. Never assume an empty archive if the live release is unknown. The manual `adopt_and_stage=true` workflow accepts that approved manifest temporarily as the environment secret `DIARY_BOOTSTRAP_MANIFEST`, verifies the live proof (or the exact public identity and empty legacy archive), and writes the baseline create-only. It then verifies that an inactive candidate can be staged. It cannot promote a Worker. Remove the temporary secret after the run.

The code-only job rebuilds that exact approved archive and approved identity, without talking to Notion. It stages an immutable Workers version, writes its private manifest using a create-only condition, rechecks the active version and tip of `main`, and promotes only the staged version. A live proof at the public hostname ties the deployed version to the build, without article text or identifiers. After adoption, the next code release checks that proof before building and rechecks the new proof after promotion. CI does not request the account-wide custom-domain list. If verification fails, it restores the previous release only if its own candidate is still active. Do not run a manual deploy in parallel with a production workflow: provider APIs have no compare-and-promote precondition, so operators must use the same release channel. If adopting a manual release later, register its new baseline first.

## Notion readiness (not publication)

The same workflow accepts a `diary-notion-ready` repository dispatch from a future verified relay and an hourly reconciliation run. It trusts no data in the dispatch. Its read-only readiness job queries exactly one production Submissions data source, requires a digest in Ready Version bound to the native title, complete body and revision target, and skips Draft or cross-source data. It logs no title, body, IDs, or readiness counts. A failed check does not mutate anything.

Enable this job separately with `DIARY_NOTION_PREFLIGHT_ENABLED=true`, a dedicated read-only `DIARY_NOTION_READ_TOKEN`, and `DIARY_NOTION_SUBMISSIONS_SOURCE`. Never connect the pilot or private notes to the production integration.

**Remaining launch gates:** provision and validate production credentials, adopt the active baseline, pass private staging with the actual Cloudflare adapter, and test a verified Notion relay. Before allowing automated content writes, integrate ticket 10's guarded publish/confirm path with immutable release manifests and ticket 11 recovery; verify the publication clock, revisions, withdrawals, privacy feedback and live URL confirmation end to end. Do not change Draft or enable either production flag just to test workflow dispatch.

## Validation

Run `node --test scripts/test-*.mjs`, `npm run test:discoverability` and `npm run test:withdrawal-build`. Tests use synthetic content. Test production jobs in a staging repository/Worker before enabling them on the blog.

## Dot Cloud verifier

The GitHub runner does not read the public site for production code releases. Before first adoption, independently inspect the live empty site and exact approved identity from Dot Cloud; if they match, set the temporary environment secret `DIARY_BOOTSTRAP_EMPTY_CLOUD_CHECKED=true` alongside the exact initial manifest. Never use it to adopt a nonempty archive. Remove both temporary values after staging.

Automated code releases must correspond to one PR merged into main. GitHub posts a machine-only request on that PR with the commit, candidate version, proof, nonce, and run ID. Dot Cloud reads only the intended site's public version proof. A receipt from the repository owner, for exactly that request and within its wait window, is necessary for success. No diary content or secrets appear in comments. On failure or timeout, the workflow restores the former active version if the provisional candidate is still the current one. Store the approved receipt in private R2 for future code releases. If the runner is terminated outside the normal rollback path, the next run refuses to build from an unconfirmed baseline; the operator must reconcile the active version before continuing. None of this activates Notion publishing.
