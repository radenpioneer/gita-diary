# Use Cloudflare zone aggregates for private readership reports

## Decision

Use Cloudflare's zone-scoped GraphQL Analytics API as the preferred aggregate source. Query only the seven-day reporting window and aggregate page-view counts by the public entry path and approximate country, plus the weekly unique estimate. Keep only totals, public entry paths, and ISO country codes in the private report. Never retrieve, log, or persist raw visitor identifiers or IP addresses.

Cloudflare's current documentation lists `httpRequestsAdaptiveGroups` on Free zones with at least 31 days of retention. Its aggregated fields support grouped counts, unique values and dimensions. Cloudflare defines page views as successful HTML responses and exposes country/path dimensions. The weekly unique figure is an estimate derived by Cloudflare from aggregate uniqueness; do not describe it as identified people. Results depend on zone routing, page-load definitions, sampling, and the individual account's enabled datasets.

Cloudflare Web Analytics is documented as free and privacy-first. The GraphQL Analytics API documents request limits and no per-query charge is listed in the reviewed docs. Expected incremental analytics product cost is therefore $0 based on published pricing, subject to future changes; this does not estimate Worker execution or other existing account charges.

## Availability boundary

Docs establish published product availability, not this project's account access. Before activation, verify a zone-scoped token, enabled dataset, exact dimensions, hostname routing, and returned fields for this Cloudflare account. No account, token, beacon, or report destination is configured by this change. If a metric is absent or a source fails, write it as unavailable; do not substitute made-up values. Writing the private report remains independent from site builds and publication.

The implementation seam accepts aggregates only and writes a private report via an injected writer. It computes the previous diary day and the seven calendar days ending on it in WIB. A repeated run updates the same report for the same dates.

## Sources

- [Cloudflare Web Analytics](https://developers.cloudflare.com/web-analytics/about/) (free, privacy-first; RUM page views and visitors)
- [GraphQL Analytics API limits](https://developers.cloudflare.com/analytics/graphql-api/limits/) (`httpRequestsAdaptiveGroups` availability and retention)
- [GraphQL datasets](https://developers.cloudflare.com/analytics/graphql-api/features/data-sets/) (aggregated groups and uniqueness)
- [Cloudflare Analytics types](https://developers.cloudflare.com/analytics/types-of-analytics/) (product pricing/availability overview)
- [Zone analytics](https://developers.cloudflare.com/analytics/account-and-zone-analytics/zone-analytics/) (page-view meaning and country view)

