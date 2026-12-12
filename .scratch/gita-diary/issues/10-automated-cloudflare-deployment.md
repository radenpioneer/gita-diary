# 10: Automated Cloudflare deployment

**What to build:** Take an authorized Notion submission through a verified webhook, static build, and Cloudflare deployment. Demonstrate the flow privately before launch.

**Blocked by:** 05 Privacy and revision feedback

**Status:** ready-for-agent

**Spec stories:** 16, 17, 18, 33, 38

- [ ] Verify incoming webhook authenticity and recheck the current submission and authorized version. Reject invalid requests and ignore drafts, feedback-only updates, and unchanged public content.
- [ ] Move Ready to Publishing and run privacy checks before deployment. Keep rejected submissions out of the release and return private feedback.
- [ ] Verify the deployed version and permanent URL before setting Published. Write the URL and actual first publication time back to Notion without triggering a rebuild loop.
- [ ] Demonstrate that a failed release leaves the previous site available and never reports false success. No publishing operation writes to the source repository.
