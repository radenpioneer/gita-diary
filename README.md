# Gita Diary

An Astro static reader for Gita’s diary. Notion remains the content source of record; this prototype builds pages from an explicitly opted-in, local-only fixture so it can be checked without a Notion connection or credentials.

## Local checks

```sh
npm ci
npm run test:reader
npm run build
```

`npm run build` produces an empty archive by default. It never connects to Notion. `npm run test:reader` creates unique disposable entries under `.local/`, explicitly uses the test-only `astro.config.test.mjs`, serves the generated static files over HTTP, verifies the links and pages, and removes the fixture and generated assets when done. It refuses to overwrite an existing fixture or alter an existing `.cloudflare/` state/output directory. The production config always supplies an empty archive and never reads `.local/`. Do not put real diary content or credentials there. The `.local/` directory and generated output are ignored by Git.

Run `npm run test:reader` before a separate `npm run build`; the reader test refuses to replace existing generated assets. It checks Indonesian empty-state and date output, an optional title, an untitled entry, distinct stable ID-based URLs (including after a title edit), HTTP delivery for each linked page, and responsive viewport styles. When Google Chrome is installed (or `CHROME_BIN` is set), it also captures the index and entries at 390×844 and 1440×900, then deletes the temporary screenshots.

## Project structure

- `src/pages/` contains the static index and individual entry routes.
- `src/lib/entries.ts` validates the static build input and creates reader labels and WIB dates.
- `.scratch/gita-diary/` contains the working specification and implementation tickets.

See `CONTEXT.md`, `docs/diary.md`, and the relevant ADRs before changing editorial or publishing behavior.
