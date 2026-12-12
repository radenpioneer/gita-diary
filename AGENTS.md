## Development

When starting the dev server, use background mode:

```
astro dev --background
```

Manage the background server with `astro dev stop`, `astro dev status`, and `astro dev logs`.

## Cloudflare

Use the local Cloudflare CLI (`npx cf`) for Cloudflare tasks unless this project has a Wrangler configuration file.

## Documentation

Full documentation: https://docs.astro.build

Consult these guides before working on related tasks:

- [Adding pages, dynamic routes, or middleware](https://docs.astro.build/en/guides/routing/)
- [Working with Astro components](https://docs.astro.build/en/basics/astro-components/)
- [Using React, Vue, Svelte, or other framework components](https://docs.astro.build/en/guides/framework-components/)
- [Adding or managing content](https://docs.astro.build/en/guides/content-collections/)
- [Adding styles or using Tailwind](https://docs.astro.build/en/guides/styling/)
- [Supporting multiple languages](https://docs.astro.build/en/guides/internationalization/)

## Agent skills

### Issue tracker

Issues and specs live in `.scratch/`. See `docs/agents/issue-tracker.md` when publishing, fetching, or updating them.

### Triage labels

Use the five default triage labels. See `docs/agents/triage-labels.md` when reading or assigning a ticket status.

### Domain docs

This repo uses a single-context layout. See `docs/agents/domain.md` before exploring the domain or proposing a domain change.
