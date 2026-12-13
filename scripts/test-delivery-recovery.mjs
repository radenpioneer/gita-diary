import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDeliveryRecovery, retryDelay } from '../publisher/delivery-recovery.mjs';

const now = '2026-12-13T10:00:00.000Z';
const row = (id, version = 'v1', status = 'Ready') => ({ id, pageId: `page-${id}`, version, authorizedVersion: version, status });
function fixture({ archive = { complete: true, entries: [row('a')] }, overrides = {} } = {}) {
  const calls = [];
  const eventClaims = new Set();
  let failureCount = 0;
  const adapters = {
    listArchive: async () => structuredClone(archive),
    getCurrentSubmission: async (pageId) => archive.entries.find((item) => item.pageId === pageId) ?? null,
    acquireLock: async ({ key }) => ({ token: `lease:${key}`, fence: 1 }),
    releaseLock: async (lease) => calls.push(['unlock', lease.fence]),
    processSubmission: async (submission, context) => { calls.push(['process', submission.id, context.expectedVersion, context.fence, context.trigger]); return { status: 'published' }; },
    claimEvent: async ({ eventId }) => { if (eventClaims.has(eventId)) return false; eventClaims.add(eventId); return true; },
    claimAlert: async () => true,
    scheduleRetry: async (job) => calls.push(['scheduled-retry', job]),
    recordFailure: async (failure) => { failureCount += 1; calls.push(['failure', failure.key, failure.code, failureCount]); return { attempt: failureCount }; },
    sendPrivateAlert: async (alert) => calls.push(['alert', alert]),
    now: () => now,
    ...overrides,
  };
  return { calls, recovery: createDeliveryRecovery(adapters) };
}

test('retry delays increase and cap', () => {
  assert.deepEqual([1, 2, 3, 99].map(retryDelay), [60_000, 300_000, 900_000, 3_600_000]);
});

test('hourly reconciliation discovers missed events and ignores duplicate or delayed callbacks by re-reading current state', async () => {
  const { calls, recovery } = fixture();
  const result = await recovery.reconcile();
  assert.deepEqual(result, { status: 'complete', processed: 1, skipped: 0, pending: 0, retryScheduled: 0, retryUnscheduled: 0 });
  assert.deepEqual(calls[0], ['process', 'a', 'v1', 1, 'reconciliation']);
  const event = { id: '12345678-1234-1234-1234-123456789012', pageId: 'page-a' };
  assert.deepEqual(await recovery.handleVerifiedEvent(event), { status: 'published' });
  assert.deepEqual(await recovery.handleVerifiedEvent(event), { status: 'ignored', reason: 'duplicate-event' });
  assert.equal(calls.filter(([name]) => name === 'process').length, 2);
});

test('incomplete archive fails closed before processing any entry', async () => {
  const { calls, recovery } = fixture({ archive: { complete: false, entries: [row('a')] } });
  const result = await recovery.reconcile();
  assert.equal(result.status, 'pending');
  assert.equal(result.reason, 'archive-incomplete');
  assert.equal(result.pending, 1);
  assert.equal(result.retryScheduled, 1);
  assert.equal(calls.some(([name]) => name === 'process'), false);
});

test('reconciliation re-reads source authorization and skips stale or non-ready rows', async () => {
  const archive = { complete: true, entries: [row('a'), row('b')] };
  const { calls, recovery } = fixture({ archive, overrides: { getCurrentSubmission: async (pageId) => pageId === 'page-a' ? { ...row('a', 'v2'), status: 'Ready' } : { ...row('b', 'v1', 'Draft') } } });
  assert.deepEqual(await recovery.reconcile(), { status: 'complete', processed: 0, skipped: 2, pending: 0, retryScheduled: 0, retryUnscheduled: 0 });
  assert.equal(calls.some(([name]) => name === 'process'), false);
});

test('failed work records bounded retry metadata and sends content-free alert only after persistent failure', async () => {
  const { calls, recovery } = fixture({ overrides: {
    processSubmission: async () => { throw new Error('PRIVATE DRAFT and secret'); },
    failureThreshold: 2,
  } });
  const one = await recovery.handleVerifiedEvent({ id: '12345678-1234-1234-1234-123456789011', pageId: 'page-a' });
  const two = await recovery.handleVerifiedEvent({ id: '12345678-1234-1234-1234-123456789012', pageId: 'page-a' });
  assert.equal(one.status, 'retry-scheduled');
  assert.equal(one.alert, 'not-due');
  assert.equal(two.status, 'retry-scheduled');
  assert.equal(two.alert, 'sent');
  const alert = calls.find(([name]) => name === 'alert')?.[1];
  assert.deepEqual(Object.keys(alert).sort(), ['code', 'occurredAt', 'retryAt', 'severity']);
  assert.doesNotMatch(JSON.stringify(alert), /PRIVATE|secret|page-a|evt-/);
  assert.equal(calls.filter(([name]) => name === 'failure').length, 2);
  const scheduled = calls.find(([name]) => name === 'scheduled-retry')?.[1];
  assert.deepEqual(Object.keys(scheduled).sort(), ['attempt', 'code', 'key', 'runAt']);
});

test('busy fenced lock prevents overlapping release and release failures stay safe', async () => {
  const { calls, recovery } = fixture({ overrides: { acquireLock: async () => null } });
  assert.deepEqual(await recovery.handleVerifiedEvent({ id: '12345678-1234-1234-1234-123456789011', pageId: 'page-a' }), { status: 'skipped', reason: 'in-progress' });
  assert.equal(calls.length, 0);
});

test('malformed event identifiers are rejected without touching adapters', async () => {
  const { calls, recovery } = fixture();
  assert.deepEqual(await recovery.handleVerifiedEvent({ id: 'not-an-event-id', pageId: 'page-a' }), { status: 'ignored', reason: 'invalid-event' });
  assert.deepEqual(await recovery.handleVerifiedEvent({ pageId: 'page-a' }), { status: 'ignored', reason: 'invalid-event' });
  assert.equal(calls.length, 0);
});

test('a delayed event after the source leaves Ready cannot replay or backdate publication', async () => {
  const { calls, recovery } = fixture({ overrides: {
    getCurrentSubmission: async () => ({ ...row('a', 'v1', 'Published'), publishedAt: '2026-12-13T09:59:00.000Z' }),
  } });
  assert.deepEqual(await recovery.handleVerifiedEvent({ id: '12345678-1234-1234-1234-123456789013', pageId: 'page-a' }), { status: 'skipped', reason: 'stale-or-not-ready' });
  assert.equal(calls.some(([name]) => name === 'process'), false);
});

test('retry timing crosses WIB midnight without supplying any publication timestamp', async () => {
  const { calls, recovery } = fixture({ overrides: {
    now: () => '2026-12-13T16:59:30.000Z',
    processSubmission: async (_submission, _context) => { calls.push(['process']); return { status: 'retry' }; },
  } });
  const result = await recovery.handleVerifiedEvent({ id: '12345678-1234-1234-1234-123456789014', pageId: 'page-a' });
  assert.equal(result.retryAt, '2026-12-13T17:00:30.000Z');
  const call = calls.find(([name]) => name === 'process');
  assert.equal(JSON.stringify(call).includes('publishedAt'), false);
});

test('reconciliation exposes pending scheduled and unscheduled retries instead of claiming completion', async () => {
  const { recovery: scheduled } = fixture({ overrides: { processSubmission: async () => ({ status: 'retry' }) } });
  assert.deepEqual(await scheduled.reconcile(), { status: 'pending', processed: 0, skipped: 0, pending: 1, retryScheduled: 1, retryUnscheduled: 0 });

  const { recovery: unscheduled } = fixture({ overrides: {
    processSubmission: async () => { throw new Error('private'); },
    scheduleRetry: async () => { throw new Error('queue unavailable'); },
  } });
  assert.deepEqual(await unscheduled.reconcile(), { status: 'pending', processed: 0, skipped: 0, pending: 1, retryScheduled: 0, retryUnscheduled: 1 });
});

test('persistent alert outcome distinguishes a sent alert from dedupe and send failure', async () => {
  for (const [overrides, expected] of [
    [{ claimAlert: async () => false }, 'deduped'],
    [{ sendPrivateAlert: async () => { throw new Error('private transport detail'); } }, 'failed'],
  ]) {
    const { recovery } = fixture({ overrides: {
      failureThreshold: 1,
      processSubmission: async () => ({ status: 'retry' }),
      ...overrides,
    } });
    const result = await recovery.handleVerifiedEvent({ id: '12345678-1234-1234-1234-123456789015', pageId: 'page-a' });
    assert.deepEqual(result, { status: 'retry-scheduled', reason: 'release-failed', retryAt: '2026-12-13T10:01:00.000Z', alert: expected });
  }
});
