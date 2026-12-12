# Separate Gita’s publishing permissions from repository access

The public repository contains both diary entries and executable application code. Gita uses a dedicated identity on a remote MCP server hosted on Cloudflare Workers. Its internal API validates content and restricts writes to approved files and fields before committing through a GitHub App.

The service holds the GitHub credentials. This adds a service to operate but lets Gita publish independently without giving her general repository access.
