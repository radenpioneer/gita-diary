# 14: Private readership analytics

**What to build:** Give Gita a private Notion report each morning independently of the publishing workflow.

**Blocked by:** 01 Private Notion workspace

**Status:** ready-for-agent

**Spec stories:** 34, 35, 36

- [ ] Verify aggregate source coverage and cost before choosing a provider. Prefer Cloudflare. Show daily page views, estimated weekly unique visitors, views per entry, and approximate countries. Label unavailable metrics honestly.
- [ ] At 06:00 WIB report the previous diary day and the seven days ending on it. Test month boundaries and repeated runs with controlled aggregate data.
- [ ] Exclude identities, IP addresses, individual histories, public counts, advertising trackers, engagement advice, performance targets, and unsolicited notifications.
- [ ] Test unavailable data and failed report writes. Publishing stays independent and report changes cannot trigger a site rebuild.
