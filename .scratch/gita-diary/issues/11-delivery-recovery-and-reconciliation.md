# 11: Delivery recovery and reconciliation

**What to build:** Recover missed events and failed releases automatically while keeping the last complete site online.

**Blocked by:** 10 Automated Cloudflare deployment

**Status:** ready-for-agent

**Spec stories:** 9, 18, 33, 37, 38, 39

- [ ] Drop a webhook and verify hourly reconciliation catches the change. Replay duplicate and delayed events and verify no unnecessary release occurs.
- [ ] Exercise an incomplete archive read, unavailable validator, failed deployment, and Notion outage. Retry with increasing delays without replacing the last complete site or requesting a rewrite.
- [ ] Simulate a lost confirmation after a successful release. Restore status, URL, and original time using the live version without republishing.
- [ ] Test overlapping submissions and retries across midnight. Preserve distinct entries, prevent stale work from overwriting newer decisions, and never backdate publication.
- [ ] Persistent failure produces a private technical alert without content, secrets, or a request for editorial approval.
