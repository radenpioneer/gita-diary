import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import { test } from 'node:test';
import { handleNotionWebhook, verifyNotionWebhookSignature } from '../publisher/cloudflare-deployment.mjs';
import { DEFAULT_SITE_IDENTITY } from '../src/lib/site-identity.mjs';

const token = 'synthetic-webhook-secret-not-real';
const settings = { ...DEFAULT_SITE_IDENTITY, title: 'Synthetic Diary', about: 'Synthetic AI disclosure.' };
const event = { id: 'event-1', type: 'page.properties_updated', entity: { id: '12345678-1234-1234-1234-123456789012', type: 'page' } };
const current = {
  id: 'entry-1', pageId: '12345678-1234-1234-1234-123456789012', status: 'Ready', version: 'v2', authorizedVersion: 'v2',
  contentHash: 'sha256:synthetic-content-v2',
  submission: {
    id: 'entry-1', status: 'Ready', version: 'v2', title: 'Catatan sintetis',
    content: 'Tulisan uji yang tidak memuat data pribadi.',
    url: 'https://diary.example/entry/entry-1/', excerpt: 'Tulisan uji.',
    metadata: { publishedAt: '2026-12-13T00:00:00Z' }, settings,
  },
};
function signedRequest(body = JSON.stringify(event), secret = token) {
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  return new Request('https://publisher.example/webhook', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-notion-signature': `sha256=${signature}` }, body,
  });
}
function currentPublicHash() {
  const entry = { id: current.submission.id, title: current.submission.title, content: current.submission.content, url: current.submission.url, excerpt: current.submission.excerpt, metadata: current.submission.metadata, settings: current.submission.settings };
  return `sha256:${createHash('sha256').update(JSON.stringify(entry)).digest('hex')}`;
}
function fakeAdapters(overrides = {}) {
  const calls = [];
  let deployedContentHash = null;
  const source = structuredClone(current);
  return {
    calls,
    adapters: {
      getCurrentSubmission: async (pageId) => { calls.push(['read', pageId]); return pageId === source.pageId ? structuredClone(source) : null; },
      publicOrigin: 'https://diary.example',
      acquireReleaseLock: async ({ key }) => { calls.push(['lock', key]); return { token: 'synthetic-lease-token', fence: 1 }; },
      releaseReleaseLock: async ({ key, leaseFence }) => { calls.push(['unlock', key, leaseFence]); },
      markPublishing: async ({ pageId, expectedVersion, leaseFence }) => { calls.push(['publishing', pageId, expectedVersion, leaseFence]); source.status = 'Publishing'; return true; },
      getDeployedVersion: async () => null,
      buildRelease: async ({ authorizedSubmission, contentHash }) => { calls.push(['build', 'v2']); deployedContentHash = contentHash; return { releaseId: 'release-v2', contentHash, artifact: { synthetic: true }, entryUrl: authorizedSubmission.url }; },
      deployRelease: async ({ artifact, pageId, expectedVersion, leaseFence }) => { calls.push(['deploy', artifact.synthetic, pageId, expectedVersion, leaseFence]); return { deploymentId: 'deploy-v2', url: 'https://deploy-v2.pages.dev', version: 'release-v2' }; },
      verifyDeployment: async ({ deployment }) => ({ ready: true, version: deployment.version, contentHash: deployedContentHash, publishedAt: '2026-12-13T00:00:01.000Z', entryUrls: ['https://diary.example/entry/entry-1/'] }),
      markPublished: async (result) => { calls.push(['published', result.version, result.url]); return true; },
      writePrivateFeedback: async () => {},
      privateTerms: [],
      ...overrides,
    },
  };
}

test('Notion HMAC verifies raw bytes and rejects missing, malformed, or wrong signatures', async () => {
  const request = signedRequest('{"synthetic": "raw body"}');
  assert.equal(await verifyNotionWebhookSignature({ body: '{"synthetic": "raw body"}', signature: request.headers.get('x-notion-signature'), verificationToken: token }), true);
  assert.equal(await verifyNotionWebhookSignature({ body: '{"synthetic":"raw body"}', signature: request.headers.get('x-notion-signature'), verificationToken: token }), false);
  assert.equal(await verifyNotionWebhookSignature({ body: '{}', signature: null, verificationToken: token }), false);
  assert.equal(await verifyNotionWebhookSignature({ body: '{}', signature: 'sha256=not-hex', verificationToken: token }), false);
  assert.equal(await verifyNotionWebhookSignature({ body: '{}', signature: 'sha256=' + '0'.repeat(64), verificationToken: '' }), false);
});

test('authorized Ready version passes the privacy gate and is published only after version and URL verification', async () => {
  const { adapters, calls } = fakeAdapters();
  const result = await handleNotionWebhook({ request: signedRequest(), verificationToken: token, adapters });
  assert.deepEqual(result, { status: 'published', version: 'v2', url: 'https://diary.example/entry/entry-1/' });
  assert.deepEqual(calls.map(([name]) => name), ['read', 'lock', 'publishing', 'build', 'read', 'read', 'deploy', 'published', 'unlock']);
  assert.deepEqual(calls.find(([name]) => name === 'deploy').slice(2), [current.pageId, current.version, 1]);
});

test('invalid signature never reads Notion or starts release work', async () => {
  const { adapters, calls } = fakeAdapters();
  const result = await handleNotionWebhook({ request: new Request('https://publisher.example/webhook', { method: 'POST', body: '{}' }), verificationToken: token, adapters });
  assert.deepEqual(result, { status: 'rejected', reason: 'unauthorized' });
  assert.deepEqual(calls, []);
});

test('feedback-only, unsupported, draft, and duplicate events do not rebuild', async () => {
  for (const [body, status] of [
    [JSON.stringify({ ...event, type: 'page.deleted' }), 'ignored'],
    [JSON.stringify({ ...event, type: 'page.properties_updated', entity: { id: '12345678-1234-1234-1234-123456789012', type: 'database' } }), 'ignored'],
  ]) {
    const { adapters, calls } = fakeAdapters();
    const result = await handleNotionWebhook({ request: signedRequest(body), verificationToken: token, adapters });
    assert.equal(result.status, status);
    assert.deepEqual(calls, []);
  }
  for (const state of ['Draft', 'Published', 'Withdrawn']) {
    const { adapters, calls } = fakeAdapters({ getCurrentSubmission: async (pageId) => { calls.push(['read', pageId]); return { ...structuredClone(current), status: state }; } });
    const result = await handleNotionWebhook({ request: signedRequest(), verificationToken: token, adapters });
    assert.deepEqual(result, { status: 'ignored', reason: 'not-ready' });
    assert.deepEqual(calls.map(([name]) => name), ['read']);
  }
});

test('edited-after-Ready version is not published and stale status cannot be claimed', async () => {
  const { adapters, calls } = fakeAdapters({ getCurrentSubmission: async (pageId) => { calls.push(['read', pageId]); return { ...structuredClone(current), version: 'v3' }; } });
  const result = await handleNotionWebhook({ request: signedRequest(), verificationToken: token, adapters });
  assert.deepEqual(result, { status: 'ignored', reason: 'authorization-mismatch' });
  assert.deepEqual(calls.map(([name]) => name), ['read']);
});

test('a duplicate in-flight release is ignored before any state transition or deployment', async () => {
  const { adapters, calls } = fakeAdapters({ acquireReleaseLock: async () => { calls.push(['lock-busy']); return false; } });
  const result = await handleNotionWebhook({ request: signedRequest(), verificationToken: token, adapters });
  assert.deepEqual(result, { status: 'ignored', reason: 'release-in-progress' });
  assert.deepEqual(calls.map(([name]) => name), ['read', 'lock-busy']);
});

test('failed private feedback write retries instead of reporting Needs Revision', async () => {
  const leaked = 'Synthetic Private Name';
  const { adapters, calls } = fakeAdapters({
    getCurrentSubmission: async (pageId) => { calls.push(['read', pageId]); return { ...structuredClone(current), submission: { ...structuredClone(current.submission), content: `${leaked} private words` } }; },
    privateTerms: [leaked],
    writePrivateFeedback: async () => false,
  });
  const result = await handleNotionWebhook({ request: signedRequest(), verificationToken: token, adapters });
  assert.deepEqual(result, { status: 'retry' });
  assert.equal(calls.some(([name]) => name === 'deploy'), false);
});

test('source withdrawal or edit during build blocks promotion', async () => {
  for (const mutate of [
    (row) => { row.status = 'Withdrawn'; },
    (row) => { row.version = 'v3'; row.authorizedVersion = 'v3'; },
    (row) => { row.submission.content = 'Edited after Ready'; },
  ]) {
    let row = structuredClone(current);
    const { adapters, calls } = fakeAdapters({
      getCurrentSubmission: async (pageId) => { calls.push(['read', pageId]); return structuredClone(row); },
      markPublishing: async () => { row.status = 'Publishing'; return true; },
      buildRelease: async ({ authorizedSubmission, contentHash }) => {
        calls.push(['build', 'v2']);
        mutate(row);
        return { releaseId: 'release-v2', contentHash, artifact: { synthetic: true }, entryUrl: authorizedSubmission.url };
      },
    });
    const result = await handleNotionWebhook({ request: signedRequest(), verificationToken: token, adapters });
    assert.deepEqual(result, { status: 'retry' });
    assert.equal(calls.some(([name]) => name === 'deploy'), false);
  }
});

test('a source edit between final validation and deploy fails the immediate pre-promotion reread', async () => {
  let row = structuredClone(current);
  let validations = 0;
  const { adapters, calls } = fakeAdapters({
    getCurrentSubmission: async (pageId) => { calls.push(['read', pageId]); return structuredClone(row); },
    markPublishing: async () => { row.status = 'Publishing'; return true; },
    validator: async () => {
      if (++validations === 2) row.submission.content = 'Changed while release was being checked.';
      return null;
    },
  });
  const result = await handleNotionWebhook({ request: signedRequest(), verificationToken: token, adapters });
  assert.deepEqual(result, { status: 'retry' });
  assert.equal(calls.some(([name]) => name === 'deploy'), false);
});

test('only the trusted canonical permalink for the stable entry ID can be released', async () => {
  for (const url of [
    'https://evil.example/entry/entry-1/',
    'https://diary.example/entry/another-entry/',
    'https://diary.example/entry/entry-1/?draft=true',
    'https://diary.example/entry/entry-1/#preview',
  ]) {
    let reads = 0;
    const { adapters, calls } = fakeAdapters({ getCurrentSubmission: async (pageId) => ({ ...structuredClone(current), pageId, status: ++reads === 1 ? 'Ready' : 'Publishing', submission: { ...structuredClone(current.submission), url } }) });
    const result = await handleNotionWebhook({ request: signedRequest(), verificationToken: token, adapters });
    assert.deepEqual(result, { status: 'retry' });
    assert.equal(calls.some(([name]) => name === 'deploy'), false);
  }
});

test('privacy rejection returns only redacted feedback and performs no build/deploy', async () => {
  const leaked = 'Synthetic Private Name';
  const { adapters, calls } = fakeAdapters({
    getCurrentSubmission: async (pageId) => { calls.push(['read', pageId]); return { ...structuredClone(current), submission: { ...structuredClone(current.submission), content: `${leaked} private words` } }; },
    privateTerms: [leaked],
    writePrivateFeedback: async (result) => { calls.push(['feedback', result.status, result.feedback]); return true; },
  });
  const result = await handleNotionWebhook({ request: signedRequest(), verificationToken: token, adapters });
  assert.deepEqual(result, { status: 'needs-revision' });
  assert.deepEqual(calls.map(([name]) => name), ['read', 'lock', 'publishing', 'feedback', 'unlock']);
  assert.doesNotMatch(JSON.stringify(result), /Synthetic|private words/);
});

test('incomplete build or failed deploy leaves prior version untouched and does not confirm Published', async () => {
  for (const overrides of [
    { buildRelease: async () => { throw new Error('private text should not leak'); } },
    { deployRelease: async () => { throw new Error('token should not leak'); } },
    { verifyDeployment: async () => ({ ready: false, version: 'other', entryUrls: [] }) },
  ]) {
    const { adapters, calls } = fakeAdapters(overrides);
    const result = await handleNotionWebhook({ request: signedRequest(), verificationToken: token, adapters });
    assert.deepEqual(result, { status: 'retry' });
    assert.equal(calls.some(([name]) => name === 'published'), false);
  }
});

test('failed build or upload preserves the last complete deployment', async () => {
  const prior = { version: 'release-v1', contentHash: 'sha256:prior', entryUrl: 'https://diary.example/entry/old' };
  for (const failure of [
    { buildRelease: async () => { throw new Error('synthetic build outage'); } },
    { deployRelease: async () => { throw new Error('synthetic upload outage'); } },
  ]) {
    let active = structuredClone(prior);
    const { adapters } = fakeAdapters({ getDeployedVersion: async () => structuredClone(active), ...failure });
    const result = await handleNotionWebhook({ request: signedRequest(), verificationToken: token, adapters });
    assert.deepEqual(result, { status: 'retry' });
    assert.deepEqual(active, prior);
  }
});

test('deployment version or permanent URL mismatch cannot be reported Published', async () => {
  for (const verification of [
    { ready: true, version: 'stale', entryUrls: ['https://diary.example/entry/entry-1/'] },
    { ready: true, version: 'release-v2', entryUrls: ['https://diary.example/entry/other'] },
  ]) {
    const { adapters, calls } = fakeAdapters({ verifyDeployment: async () => ({ ...verification, contentHash: `sha256:${'0'.repeat(64)}`, publishedAt: '2026-12-13T00:00:01.000Z' }) });
    const result = await handleNotionWebhook({ request: signedRequest(), verificationToken: token, adapters });
    assert.deepEqual(result, { status: 'retry' });
    assert.equal(calls.some(([name]) => name === 'published'), false);
  }
});

test('same authorized content already live recovers private confirmation without rebuilding', async () => {
  const contentHash = currentPublicHash();
  const { adapters, calls } = fakeAdapters({ getDeployedVersion: async () => ({ contentHash, version: 'release-v2', entryUrl: current.submission.url, publishedAt: '2026-12-13T00:00:00.000Z' }), verifyDeployment: async ({ deployment }) => ({ ready: true, version: deployment.version, contentHash, publishedAt: '2026-12-13T00:00:00.000Z', entryUrls: ['https://diary.example/entry/entry-1/'] }) });
  const result = await handleNotionWebhook({ request: signedRequest(), verificationToken: token, adapters });
  assert.equal(result.status, 'published');
  assert.deepEqual(calls.map(([name]) => name), ['read', 'lock', 'publishing', 'published', 'unlock']);
});

test('adapter failures and malformed webhook payloads return safe retry or rejection', async () => {
  const { adapters } = fakeAdapters({ getCurrentSubmission: async () => { throw new Error('secret'); } });
  assert.deepEqual(await handleNotionWebhook({ request: signedRequest(), verificationToken: token, adapters }), { status: 'retry' });
  const bad = signedRequest('{not json');
  assert.deepEqual(await handleNotionWebhook({ request: bad, verificationToken: token, adapters: fakeAdapters().adapters }), { status: 'rejected', reason: 'invalid-event' });
});


test('oversized streamed input without a declared length is rejected before a source read', async () => {
  let cancelled = false;
  const body = new ReadableStream({
    pull(controller) { controller.enqueue(new Uint8Array(32 * 1024)); },
    cancel() { cancelled = true; },
  });
  const { adapters, calls } = fakeAdapters();
  const request = new Request('https://publisher.example/webhook', {
    method: 'POST', body, duplex: 'half', headers: { 'x-notion-signature': 'sha256=' + '0'.repeat(64) },
  });
  assert.deepEqual(await handleNotionWebhook({ request, verificationToken: token, adapters }), { status: 'rejected', reason: 'invalid-event' });
  assert.equal(cancelled, true);
  assert.deepEqual(calls, []);
});
