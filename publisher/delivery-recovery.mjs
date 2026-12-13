const MAX_DELAY_MS = 60 * 60 * 1000;
const PAGE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
const EVENT_ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const RETRY_DELAYS_MS = Object.freeze([60_000, 5 * 60_000, 15 * 60_000, MAX_DELAY_MS]);
const SAFE_FAILURE_CODES = new Set(['archive-incomplete', 'source-unavailable', 'release-failed']);

export function retryDelay(attempt) {
  if (!Number.isSafeInteger(attempt) || attempt < 1) throw new TypeError('Invalid retry attempt');
  return RETRY_DELAYS_MS[Math.min(attempt - 1, RETRY_DELAYS_MS.length - 1)];
}

function validSubmission(value) {
  return value && typeof value === 'object'
    && typeof value.id === 'string' && PAGE_ID.test(value.id)
    && typeof value.pageId === 'string' && PAGE_ID.test(value.pageId)
    && typeof value.version === 'string' && value.version.length > 0
    && value.authorizedVersion === value.version
    && ['Ready', 'Publishing'].includes(value.status);
}

function completeAdapters(adapters) {
  return adapters && [
    'listArchive', 'getCurrentSubmission', 'acquireLock', 'releaseLock', 'processSubmission',
    'recordFailure', 'scheduleRetry', 'sendPrivateAlert', 'claimEvent', 'claimAlert', 'now',
  ].every((name) => typeof adapters[name] === 'function');
}

function validLease(lease) {
  return lease && typeof lease.token === 'string' && lease.token.length > 0
    && Number.isSafeInteger(lease.fence) && lease.fence > 0;
}

function validNow(value) {
  return typeof value === 'string' && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;
}

/**
 * Recovery orchestration around the ticket-10 release handler. Adapters must make
 * event claims, fenced leases, retry counters, and alert dedupe atomic in durable storage.
 * `processSubmission` must recheck the live authorization and verify the currently
 * deployed artifact before deciding whether a new release is needed.
 */
export function createDeliveryRecovery(adapters) {
  if (!completeAdapters(adapters)) throw new TypeError('Invalid recovery adapters');
  const threshold = adapters.failureThreshold ?? 5;
  if (!Number.isSafeInteger(threshold) || threshold < 1) throw new TypeError('Invalid failure threshold');

  async function safelyAlert(code, attempt, retryAt) {
    const severity = attempt >= threshold ? 'persistent' : 'transient';
    if (severity !== 'persistent' || typeof adapters.sendPrivateAlert !== 'function') return;
    const alert = { code, severity, occurredAt: adapters.now(), retryAt };
    if (!validNow(alert.occurredAt) || !validNow(alert.retryAt)) return;
    // Only fixed codes and timestamps cross the private technical alert boundary.
    if (!(await adapters.claimAlert({ code, attempt }))) return;
    await adapters.sendPrivateAlert(alert);
  }

  async function processPage(pageId, { trigger, eventId, expectedVersion } = {}) {
    if (typeof pageId !== 'string' || !PAGE_ID.test(pageId)) return { status: 'ignored', reason: 'invalid-event' };
    if (eventId !== undefined && (typeof eventId !== 'string' || !EVENT_ID.test(eventId))) return { status: 'ignored', reason: 'invalid-event' };
    if (!['webhook', 'reconciliation'].includes(trigger)) return { status: 'ignored', reason: 'invalid-event' };

    try {
      if (eventId && !(await adapters.claimEvent({ eventId }))) {
        return { status: 'ignored', reason: 'duplicate-event' };
      }
      const current = await adapters.getCurrentSubmission(pageId);
      if (!validSubmission(current) || current.pageId !== pageId || (expectedVersion && current.version !== expectedVersion)) {
        return { status: 'skipped', reason: 'stale-or-not-ready' };
      }
      const lease = await adapters.acquireLock({ key: `${pageId}:${current.version}`, leaseSeconds: 300 });
      if (!validLease(lease)) return { status: 'skipped', reason: 'in-progress' };
      try {
        const fresh = await adapters.getCurrentSubmission(pageId);
        if (!validSubmission(fresh) || fresh.pageId !== pageId || fresh.id !== current.id || fresh.version !== current.version || fresh.authorizedVersion !== current.authorizedVersion) {
          return { status: 'skipped', reason: 'stale-or-not-ready' };
        }
        const result = await adapters.processSubmission(fresh, {
          trigger, expectedVersion: fresh.version, leaseToken: lease.token, fence: lease.fence,
        });
        if (!result || !['published', 'unchanged', 'needs-revision', 'retry'].includes(result.status)) throw new Error('Unverified release result');
        if (result.status === 'retry') return await noteFailure('release-failed', `${pageId}:${fresh.version}`);
        return { status: result.status };
      } finally {
        try { await adapters.releaseLock({ key: `${pageId}:${current.version}`, token: lease.token, fence: lease.fence }); } catch { /* Expiring fenced lease is the recovery fallback. */ }
      }
    } catch {
      return await noteFailure('source-unavailable', pageId);
    }
  }

  async function noteFailure(code, key = 'archive') {
    const validCode = SAFE_FAILURE_CODES.has(code) ? code : 'release-failed';
    try {
      const recorded = await adapters.recordFailure({ key, code: validCode, at: adapters.now() });
      const attempt = Number.isSafeInteger(recorded?.attempt) && recorded.attempt > 0 ? recorded.attempt : 1;
      const retryAt = new Date(Date.parse(adapters.now()) + retryDelay(attempt)).toISOString();
      await adapters.scheduleRetry({ key, code: validCode, attempt, runAt: retryAt });
      await safelyAlert(validCode, attempt, retryAt);
      return { status: attempt >= threshold ? 'alerted' : 'retry', reason: validCode, retryAt };
    } catch {
      return { status: 'retry', reason: 'recovery-state-unavailable' };
    }
  }

  return {
    async handleEvent(event) {
      if (!event || typeof event !== 'object') return { status: 'ignored', reason: 'invalid-event' };
      return processPage(event.pageId, { trigger: 'webhook', eventId: event.id });
    },
    async reconcile() {
      let snapshot;
      try { snapshot = await adapters.listArchive(); }
      catch { return noteFailure('source-unavailable', 'archive'); }
      if (!snapshot || snapshot.complete !== true || !Array.isArray(snapshot.entries)) return noteFailure('archive-incomplete', 'archive');
      const candidates = snapshot.entries.filter(validSubmission);
      let processed = 0;
      let skipped = snapshot.entries.length - candidates.length;
      for (const candidate of candidates) {
        const result = await processPage(candidate.pageId, { trigger: 'reconciliation', expectedVersion: candidate.version });
        if (['published', 'unchanged', 'needs-revision'].includes(result.status)) processed += 1;
        else skipped += 1;
      }
      return { status: 'complete', processed, skipped };
    },
  };
}
