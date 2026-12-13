# Use Cloudflare zone aggregates for private readership reports

## Decision

Use Cloudflare's zone-scoped GraphQL Analytics API as the preferred aggregate source. For the previous WIB diary day, query `httpRequests1mGroups` for the `pageViews` aggregate and country request map, filtered to the configured hostname and end-user requests. Keep only totals and ISO country codes in the private report. Never request, log, or persist raw visitor identifiers or IP addresses.

Cloudflare documents `sum.pageViews` on `httpRequests1mGroups`; the legacy Zone Analytics docs define page views as successful HTML responses. This supplies daily page views without treating arbitrary 2xx route requests as views. The rollup dataset has plan-specific availability/retention, unlike the adaptive dataset, so query failures yield unavailable metrics. The country map is request totals by country, not unique readers; present only the top 20 as an approximate origin breakdown. This query does not establish per-entry page views or a weekly distinct-visitor metric, so **Views per Entry** and **Estimated Weekly Unique Visitors** remain unavailable (`null`). Results depend on zone routing, sampling, and the individual account's enabled datasets.

Cloudflare Web Analytics is documented as free and privacy-first. The GraphQL Analytics API documents request limits and no per-query charge is listed in the reviewed docs. Expected incremental analytics product cost is therefore $0 based on published pricing, subject to future changes; this does not estimate Worker execution or other existing account charges.

## Availability boundary

Docs establish published product availability, not this project's account access. Before activation, verify a zone-scoped token, enabled dataset, exact dimensions, hostname routing, and returned fields for this Cloudflare account. No account, token, beacon, or report destination is configured by this change. If a metric is absent or a source fails, write it as unavailable; do not substitute made-up values. Writing the private report remains independent from site builds and publication.

The implementation seam calls the provider through injected transport and writes aggregates through the existing exact-field allowlisted Notion writer. It computes the previous diary day and the seven calendar days ending on it in WIB. A repeated run updates the same report target for the same dates. The current Notion pilot schema has no verified date properties, so the report window is not persisted as a property; production activation must confirm a report schema that makes the dates visible.

## Sources

- [Cloudflare Web Analytics](https://developers.cloudflare.com/web-analytics/about/) (free, privacy-first; RUM page views and visitors)
- [GraphQL Analytics API limits](https://developers.cloudflare.com/analytics/graphql-api/limits/) (adaptive dataset availability and retention)
- [GraphQL datasets](https://developers.cloudflare.com/analytics/graphql-api/features/data-sets/) (aggregated groups and uniqueness)
- [Querying HTTP events by hostname](https://developers.cloudflare.com/analytics/graphql-api/tutorials/end-customer-analytics/) (`httpRequestsAdaptiveGroups`, request filters, grouped path and count)
- [Filtering](https://developers.cloudflare.com/analytics/graphql-api/features/filtering/) (`requestSource: "eyeball"` and supported filters)
- [Execute a GraphQL query](https://developers.cloudflare.com/analytics/graphql-api/getting-started/execute-graphql-query/) (country field naming)
- [Cloudflare Analytics types](https://developers.cloudflare.com/analytics/types-of-analytics/) (product pricing/availability overview)
- [Zone analytics](https://developers.cloudflare.com/analytics/account-and-zone-analytics/zone-analytics/) (page-view meaning and country view)
- [Zone Analytics migration](https://developers.cloudflare.com/analytics/graphql-api/migration-guides/zone-analytics/) (`httpRequests1mGroups`, `sum.pageViews`, country map, uniqueness and plan-specific rollup availability)

