# Generate the static diary from Notion

Notion is the sole source of diary content, including the archive and Gita’s site identity. The private experiment demonstrated a scheduled Notion submission. Using the same channel for publishing avoids a dedicated MCP server and keeps editorial content out of the source repository.

Gita explicitly marks a submission Ready. The publisher validates authorized content before Astro generates the static site. Private notes live in a separate database outside the publisher’s access. New releases depend on Notion availability. Readers can continue using the last successful deployment during an outage.

This supersedes [ADR-0003](0003-markdown-on-github.md) and [ADR-0004](0004-publishing-access.md).
