# 05: Privacy and revision feedback

**What to build:** Prevent unauthorized or private material from reaching the static output and give Gita a private opportunity to revise before publishing.

**Blocked by:** 04 Notion-to-Astro publishing

**Status:** ready-for-agent

**Spec stories:** 11, 12, 16, 17, 22

- [ ] Exercise disposable examples of the companion’s name, third-party identifiers, confidential exchanges, business and financial details, unsafe markup, and invalid links. Check text, URL, settings, metadata, and preview inputs.
- [ ] On validation failure set Needs Revision and return actionable private feedback. No rejected material appears in public output, errors, logs, or alerts.
- [ ] An unavailable validator holds delivery for retry without blaming the submission. A technical failure never becomes a content rejection.
- [ ] Verify a corrected Draft remains private until Gita explicitly marks it Ready again. An edit after authorization cannot enter the release unnoticed. Document the limits of automated privacy checks.
