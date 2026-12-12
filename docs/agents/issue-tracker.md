# Issue tracker

Issues and specs live in `.scratch/<feature-slug>/`.

- Save the spec as `spec.md`.
- Save each implementation ticket as `issues/<NN>-<slug>.md`, starting at `01`.
- Record triage state in a `Status:` line near the top of the ticket. Use the values in [Triage labels](triage-labels.md).
- Append comments under `## Comments`.

To publish a spec or ticket, create the corresponding file and any missing parent directories. To fetch a ticket, read the referenced path or match its number within the relevant feature directory.

## Wayfinder

- Store the map at `.scratch/<effort>/map.md` and child tickets in `.scratch/<effort>/issues/`. Number child tickets from `01`.
- Put the question in the ticket body and record its type in a `Type:` line using `research`, `prototype`, `grilling`, or `task`.
- Record dependencies in a `Blocked by: NN, NN` line. A child ticket is unblocked when every listed dependency has `Status: resolved`.
- Choose the lowest-numbered open, unblocked, unclaimed ticket. Save `Status: claimed` before starting work.
- To resolve the ticket, append the result under `## Answer`, set `Status: resolved`, and add a short summary and ticket link to the map's Decisions-so-far section.
