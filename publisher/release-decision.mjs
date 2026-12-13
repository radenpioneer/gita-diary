// One approved candidate competes with its revocation for one immutable decision.
// Trusted caller binds the exact authorized bundle and version. This is not a Notion adapter or a public route.
const digest = /^[a-f0-9]{64}$/;
const uid = /^[a-z0-9-]{1,80}$/;
const originalTime = value => typeof value === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

export function releaseDecision({ store, version, baseline, candidate, now = () => new Date().toISOString() }) {
  if (!digest.test(version) || !digest.test(baseline) || !digest.test(candidate) || baseline === candidate) {
    throw new TypeError('Invalid or non-distinct release identity');
  }
  async function read() {
    const value = await store.read(); // null means an authoritative not-found, never a failed/stale read
    if (value === null) return null;
    if (value?.version !== version || !uid.test(value?.requestId ?? '') ||
        !['revoked', 'published'].includes(value?.kind) ||
        (value.kind === 'revoked' && (value.release !== baseline || value.publishedAt !== null)) ||
        (value.kind === 'published' && (value.release !== candidate || !originalTime(value.publishedAt)))) {
      throw new Error('Invalid committed release decision');
    }
    return value;
  }
  async function decide(kind, requestId, expectedVersion) {
    if (!uid.test(requestId ?? '') || typeof requestId !== 'string') throw new TypeError('Invalid request identity');
    if (expectedVersion !== version) return { result: 'version-mismatch' };
    const next = kind === 'published'
      ? { version, requestId, kind, release: candidate, publishedAt: now() }
      : { version, requestId, kind, release: baseline, publishedAt: null };
    if (kind === 'published' && !originalTime(next.publishedAt)) throw new Error('Invalid publication clock');
    let committed = await read();
    if (committed === null) {
      try { await store.createIfAbsent(next); } catch { /* a lost response is not proof of failure */ }
      committed = await read();
      if (committed === null) return { result: 'unconfirmed' };
    }
    const same = committed.requestId === requestId && committed.kind === kind;
    return { result: same ? 'committed' : 'lost', decision: committed };
  }
  return {
    status: read,
    activeRelease: async () => (await read())?.release ?? baseline,
    activate: (id, version) => decide('published', id, version),
    revoke: (id, version) => decide('revoked', id, version),
  };
}

