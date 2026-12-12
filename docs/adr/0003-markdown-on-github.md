> Superseded by [ADR-0005](0005-notion-static-publishing.md). This record describes the earlier design.

# Store diary entries as Markdown on GitHub

Each entry lives in a Markdown file committed to GitHub. This keeps the archive readable and versioned while making earlier versions recoverable after a correction. Privacy checks must run before the first commit and every revision. Private notes and rejected submissions stay out of Git.

Use the existing public website repository. Anyone can read a pushed entry before deployment finishes, and corrections leave earlier versions in public history. A separate private archive would limit that exposure but require maintaining a second repository.
