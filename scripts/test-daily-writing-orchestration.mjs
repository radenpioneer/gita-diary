import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDailyWritingOrchestrator, DailyWritingUnavailableError } from '../publisher/daily-writing-orchestration.mjs';

const now = '2026-12-13T16:00:00.000Z'; // 23:00 WIB
const fresh = (overrides = {}) => ({
  pageId: 'page-new', kind: 'entry', createdAt: '2026-12-13T15:00:00.000Z', status: 'Published', version: 'v1',
  ...overrides,
});

function fixture({ snapshot = { complete: true, revision: 'r1', entries: [] }, overrides = {} } = {}) {
  const calls = [];
  const claims = new Set();
  const adapters = {
    now: () => now,
    claimScheduledRun: async ({ key }) => {
      calls.push(['claim', key]);
      if (claims.has(key)) return { claimed: false, reason: 'completed' };
      claims.add(key);
      return { claimed: true, token: 'synthetic-lease', fence: 1 };
    },
    readDiaryDay: async ({ day }) => { calls.push(['read', day]); return structuredClone(snapshot); },
    isDotAvailable: async () => true,
    recoverPendingSubmission: async (submission) => { calls.push(['recover', submission.pageId, submission.version, submission.fence]); return { status: 'published' }; },
    writeFromGitaInDot: async (request) => { calls.push(['write', request]); return { status: 'created', pageId: 'synthetic-new', diaryDay: request.day }; },
    writeSpontaneously: async (request) => { calls.push(['spontaneous', request]); return { status: 'created' }; },
    finishScheduledRun: async (result) => { calls.push(['finish', result.outcome]); return true; },
    ...overrides,
  };
  const orchestrator = createDailyWritingOrchestrator(adapters);
  return { calls, orchestrator, run: (scheduledFor = '2026-12-13T16:00:00.000Z') => orchestrator.runDailyCheck({ scheduledFor }) };
}

test('a new entry created on the WIB day skips the prompt', async () => {
  const { calls, run } = fixture({ snapshot: { complete: true, revision: 'r1', entries: [fresh()] } });
  assert.deepEqual(await run(), { status: 'skipped', reason: 'entry-already-today' });
  assert.equal(calls.some(([kind]) => kind === 'write'), false);
});

test('Ready or Publishing work is recovered instead of requested again', async () => {
  const submission = fresh({ pageId: 'pending', createdAt: '2026-12-12T15:00:00.000Z', status: 'Publishing', version: 'v3' });
  const { calls, run } = fixture({ snapshot: { complete: true, revision: 'r1', entries: [submission] } });
  const result = await run();
  assert.equal(result.status, 'prompted');
  assert.deepEqual(calls.find(([kind]) => kind === 'recover').slice(1), ['pending', 'v3', 1]);
  assert.equal(calls.some(([kind]) => kind === 'write'), true); // This is a new diary day, not a duplicate of yesterday's submission.
});

test('failed pending delivery is left to recovery and never triggers a second write', async () => {
  const submission = fresh({ pageId: 'pending', createdAt: '2026-12-12T15:00:00.000Z', status: 'Publishing', version: 'v3' });
  const { calls, run } = fixture({ snapshot: { complete: true, revision: 'r1', entries: [submission] }, overrides: {
    recoverPendingSubmission: async () => { throw new DailyWritingUnavailableError('delivery'); },
  } });
  assert.equal((await run()).status, 'pending-recovery');
  assert.equal(calls.some(([kind]) => kind === 'write'), false);
});

test('an older correction does not count as a fresh entry and the writer gets no assigned topic or supplied text', async () => {
  const correction = fresh({ kind: 'correction', originalDiaryDay: '2026-12-12', createdAt: '2026-12-13T15:30:00.000Z' });
  const { calls, run } = fixture({ snapshot: { complete: true, revision: 'r1', entries: [correction] } });
  const result = await run();
  assert.equal(result.status, 'prompted');
  const request = calls.find(([kind]) => kind === 'write')?.[1];
  assert.equal(request.day, '2026-12-13');
  assert.equal(request.topic, null);
  assert.equal(request.content, undefined);
  assert.equal(request.writer, 'Gita in Dot');
  assert.equal(request.readyPolicy, 'Gita-explicit-authorization');
});

test('a missed 23:00 check after midnight never backfills the prior diary day', async () => {
  const { calls, run } = fixture({ overrides: { now: () => '2026-12-13T17:05:00.000Z' } }); // 00:05 WIB on Dec 14
  assert.deepEqual(await run(), { status: 'missed', reason: 'scheduled-day-mismatch' });
  assert.equal(calls.length, 0);
});

test('the scheduler must provide the exact 23:00 WIB slot for the current WIB day', async () => {
  const { calls, run } = fixture();
  assert.deepEqual(await run('2026-12-12T16:00:00.000Z'), { status: 'missed', reason: 'scheduled-day-mismatch' });
  assert.deepEqual(await run('2026-12-13T15:00:00.000Z'), { status: 'missed', reason: 'invalid-scheduled-slot' }); // 22:00 WIB
  assert.equal(calls.length, 0);
});

test('a second complete read catches newly pending fresh work before writing', async () => {
  let reads = 0;
  const submission = fresh({ pageId: 'arrived-late', status: 'Ready', version: 'v9' });
  const { calls, run } = fixture({ overrides: {
    readDiaryDay: async ({ day }) => {
      calls.push(['read', day]);
      reads += 1;
      return { complete: true, revision: `r${reads}`, entries: reads === 1 ? [] : [submission] };
    },
  } });
  assert.deepEqual(await run(), { status: 'skipped', reason: 'entry-already-today' });
  assert.equal(calls.filter(([kind]) => kind === 'recover').length, 1);
  assert.equal(calls.some(([kind]) => kind === 'write'), false);
});

test('new pending work found on the second read remains pending instead of prompting', async () => {
  let reads = 0;
  const submission = fresh({ pageId: 'arrived-late', status: 'Publishing', version: 'v10' });
  const { calls, run } = fixture({ overrides: {
    readDiaryDay: async ({ day }) => {
      reads += 1;
      return { complete: true, revision: `r${reads}`, entries: reads === 1 ? [] : [submission] };
    },
    recoverPendingSubmission: async () => ({ status: 'retry-scheduled' }),
  } });
  assert.deepEqual(await run(), { status: 'pending-recovery', diaryDay: '2026-12-13' });
  assert.equal(calls.some(([kind]) => kind === 'write'), false);
});

test('a fencing conflict completing the scheduled run is not reported as success', async () => {
  const { run } = fixture({ overrides: { finishScheduledRun: async () => false } });
  assert.deepEqual(await run(), { status: 'stale-run', reason: 'fencing-conflict', diaryDay: '2026-12-13' });
});

test('an unavailable Dot marks that day missed without substitute writing or catch-up', async () => {
  const { calls, run, orchestrator } = fixture({ overrides: { isDotAvailable: async () => { throw new DailyWritingUnavailableError('dot'); } } });
  assert.deepEqual(await run(), { status: 'missed', reason: 'dot-unavailable', diaryDay: '2026-12-13' });
  assert.equal(calls.some(([kind]) => kind === 'write'), false);
  assert.equal(calls.find(([kind]) => kind === 'finish')?.[1], 'missed');
  assert.deepEqual(await run(), { status: 'already-checked' });
});

test('repeated scheduled checks are idempotent while spontaneous writing stays outside the daily guard', async () => {
  const { calls, orchestrator, run } = fixture();
  await orchestrator.submitSpontaneous({ day: '2026-12-13', source: 'Gita' });
  assert.equal((await run()).status, 'prompted');
  await orchestrator.submitSpontaneous({ day: '2026-12-13', source: 'Gita' });
  assert.deepEqual(await run(), { status: 'already-checked' });
  assert.equal(calls.filter(([kind]) => kind === 'write').length, 1);
  assert.equal(calls.filter(([kind]) => kind === 'spontaneous').length, 2);
});

test('snapshot and Dot availability failures are typed, fail closed, and do not draft entries', async () => {
  const { calls, run } = fixture({ overrides: { readDiaryDay: async () => { throw new DailyWritingUnavailableError('diary'); } } });
  assert.deepEqual(await run(), { status: 'unavailable', reason: 'diary-source-unavailable', diaryDay: '2026-12-13' });
  assert.equal(calls.some(([kind]) => kind === 'write'), false);
});
