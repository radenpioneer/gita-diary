import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SITE_IDENTITY } from '../src/lib/site-identity.mjs';
import { adoptReleaseBaseline, deployCodeRelease, hash, parseBaseline } from '../publisher/github-release.mjs';
import { PRIMARY_ORIGIN } from '../src/lib/search-and-sharing.mjs';

const previous = 'aaaaaaaa-bbbb-cccc-dddd-000000000001';
const candidate = 'aaaaaaaa-bbbb-cccc-dddd-000000000002';
const commit = 'e'.repeat(40);
const baseline = { worker: 'gita-diary', origin: PRIMARY_ORIGIN, version: previous, commit: 'f'.repeat(40),
	identity: DEFAULT_SITE_IDENTITY, entries: [{ id: 'fixture', title: 'Approved', content: 'Approved body.', publishedAt: '2026-12-13T00:00:00Z' }] };

function sandbox() {
	const calls = [];
	let live = previous;
	return { calls, get live() { return live; }, adapters: {
		commit, active: async () => live, isLatestMain: async () => true,
		readBaseline: async () => baseline,
		build: async (input) => { calls.push('build'); assert.deepEqual(input.baseline.entries, baseline.entries); return 'asset-dir'; },
		upload: async () => { calls.push('upload'); return candidate; },
		record: async (manifest) => { calls.push('record'); assert.equal(manifest.version, candidate); assert.deepEqual(manifest.entries, baseline.entries); },
		promote: async ({ expected, candidate: next }) => { assert.equal(expected, live); calls.push('promote'); live = next; },
		verify: async ({ version, proof }) => { calls.push('verify'); return live === version && /^[0-9a-f]{64}$/.test(proof); },
	} };
}

test('code release retains approved body and stores its candidate baseline before promotion', async () => {
	const run = sandbox();
	assert.equal(await deployCodeRelease(run.adapters), 'deployed');
	assert.equal(run.live, candidate);
	assert.deepEqual(run.calls, ['build', 'upload', 'record', 'promote', 'verify']);
});

test('missing baseline and missing archive block before build', async () => {
	for (const readBaseline of [async () => undefined, async () => ({ ...baseline, entries: undefined })]) {
		const run = sandbox();
		await assert.rejects(deployCodeRelease({ ...run.adapters, readBaseline }), /baseline/);
		assert.deepEqual(run.calls, []);
	}
});

test('stale main before promotion never overwrites the live Worker', async () => {
	const run = sandbox();
	let checks = 0;
	assert.equal(await deployCodeRelease({ ...run.adapters, isLatestMain: async () => ++checks < 3 }), 'stale');
	assert.equal(run.live, previous);
	assert.deepEqual(run.calls, ['build', 'upload', 'record']);
});

test('failed verification restores the previous live version', async () => {
	const run = sandbox();
	await assert.rejects(deployCodeRelease({ ...run.adapters, verify: async () => false }), /not verified/);
	assert.equal(run.live, previous);
	assert.deepEqual(run.calls, ['build', 'upload', 'record', 'promote', 'promote']);
});

test('a failed private manifest write leaves the original version live', async () => {
	const run = sandbox();
	await assert.rejects(deployCodeRelease({ ...run.adapters, record: async () => { throw new Error('Blocked'); } }), /Blocked/);
	assert.equal(run.live, previous);
	assert.deepEqual(run.calls, ['build', 'upload']);
});

import { inspectNotionReady, notionReadyVersion } from '../src/lib/notion-publishing.mjs';
const source = 'aaaaaaaa-bbbb-cccc-dddd-000000000003';
const pageId = 'aaaaaaaa-bbbb-cccc-dddd-000000000004';
const blockId = 'aaaaaaaa-bbbb-cccc-dddd-000000000005';
const ready = ({ title = 'Approved', content = 'Approved body.', status = 'Ready', bound = true, parent = source } = {}) => ({
	id: pageId, parent: { type: 'data_source_id', data_source_id: parent },
	properties: {
		Title: { type: 'title', title: [{ plain_text: title }] }, Status: { select: { name: status } },
		'Ready Version': { rich_text: bound ? [{ plain_text: notionReadyVersion({ pageId, title, content }) }] : [] },
		'Revision Of': { relation: [], has_more: false },
	},
});
function notionMock(record, body) {
	let bodyReads = 0;
	return {
		get bodyReads() { return bodyReads; },
		fetchImpl: async (url, options) => {
			if (url.endsWith('/query')) {
				const filter = JSON.parse(options.body).filter;
				assert.deepEqual(filter.or.map((item) => item.select.equals), ['Ready', 'Publishing']);
				return Response.json({ results: [record], has_more: false });
			}
			assert.ok(url.includes('/blocks/' + pageId + '/children'));
			bodyReads++;
			return Response.json({ results: [{ id: blockId, type: 'paragraph', paragraph: { rich_text: [{ plain_text: body }] } }], has_more: false });
		},
	};
}

test('Notion preflight reads no draft or unbound body and rejects cross-source results', async () => {
	for (const record of [ready({ status: 'Draft' }), ready({ bound: false }), ready({ parent: previous })]) {
		const fake = notionMock(record, 'Never read');
		const args = { dataSourceId: source, token: 'fixture-only', fetchImpl: fake.fetchImpl };
		if (record.parent.data_source_id !== source) await assert.rejects(inspectNotionReady(args), /cross-source/);
		else assert.notEqual((await inspectNotionReady(args))[0]?.state, 'authorized');
		assert.equal(fake.bodyReads, 0);
	}
});

test('Notion preflight checks the exact native body against the Ready authorization', async () => {
	for (const [body, result] of [['Approved body.', 'authorized'], ['Edited without approval.', 'changed']]) {
		const fake = notionMock(ready(), body);
		assert.deepEqual(await inspectNotionReady({ dataSourceId: source, token: 'fixture-only', fetchImpl: fake.fetchImpl }), [{ pageId, state: result }]);
		assert.equal(fake.bodyReads, 1);
	}
});

test('ready proof must match the authorized archive from the active version', () => {
	const proof = hash({ commit: baseline.commit, entries: baseline.entries, identity: baseline.identity });
	assert.equal(parseBaseline({ ...baseline, proof }, previous).proof, proof);
	const tampered = [{ ...baseline.entries[0], content: 'Unexpected replacement.' }];
	assert.throws(() => parseBaseline({ ...baseline, proof, entries: tampered }, previous), /release proof/);
});

test('recover a lost provider confirmation without promoting twice', async () => {
	const run = sandbox();
	const result = await deployCodeRelease({ ...run.adapters, promote: async (args) => {
		await run.adapters.promote(args);
		throw new Error('Connection closed after promotion.');
	} });
	assert.equal(result, 'deployed');
	assert.equal(run.calls.filter((step) => step === 'promote').length, 1);
});

test('a mismatched public baseline proof stops a code release before building', async () => {
	const run = sandbox();
	const proof = hash({ commit: baseline.commit, entries: baseline.entries, identity: baseline.identity });
	await assert.rejects(deployCodeRelease({
		...run.adapters, readBaseline: async () => ({ ...baseline, proof }),
		verify: async ({ version, proof: received, required }) => {
			assert.equal(version, previous);
			assert.equal(received, proof);
			assert.equal(required, true);
			return false;
		},
	}), /public release proof/);
	assert.deepEqual(run.calls, []);
	assert.equal(run.live, previous);
});

test('staging validates and records a candidate but never calls promotion', async () => {
	const run = sandbox();
	assert.equal(await deployCodeRelease({ ...run.adapters, stageOnly: true }), 'staged');
	assert.equal(run.live, previous);
	assert.deepEqual(run.calls, ['build', 'upload', 'record']);
});

test('adopting a legacy release with any articles is denied unless a live proof matches', async () => {
	let recorded = false;
	const entry = { manifest: baseline, active: async () => previous, readBaseline: async () => null,
		record: async () => { recorded = true; }, verifyLegacyEmpty: async () => true, verify: async () => false };
	await assert.rejects(adoptReleaseBaseline(entry), /verified empty shell/);
	assert.equal(recorded, false);
	assert.equal(await adoptReleaseBaseline({ ...entry, manifest: { ...baseline, entries: [] } }), 'adopted');
	assert.equal(recorded, true);
});

test('loss of the external verification channel rolls back the provisional version', async () => {
	const run = sandbox();
	await assert.rejects(deployCodeRelease({ ...run.adapters, verify: async () => { throw new Error('Verification transport lost.'); } }), /not verified/);
	assert.equal(run.live, previous);
});

test('manual adoption records only a cloud receipt matching the active version and archive', async () => {
	const proof = hash({ commit: baseline.commit, entries: baseline.entries, identity: baseline.identity });
	const manifest = { ...baseline, proof };
	const calls = [];
	const setup = {
		manifest, active: async () => previous, readBaseline: async () => null,
		record: async () => calls.push('manifest'),
		verify: async () => false,
		recordProof: async (evidence) => {
			assert.deepEqual(evidence, { version: previous, proof });
			calls.push('proof');
			return true;
		},
	};
	for (const cloudEvidence of [{ version: candidate, proof }, { version: previous, proof: '0'.repeat(64) }]) {
		await assert.rejects(adoptReleaseBaseline({ ...setup, cloudEvidence }), /exact active manifest/);
	}
	assert.deepEqual(calls, []);
	await assert.rejects(adoptReleaseBaseline(setup), /Active release proof is different/);
	assert.equal(await adoptReleaseBaseline({ ...setup, cloudEvidence: { version: previous, proof } }), 'adopted');
	assert.deepEqual(calls, ['manifest', 'proof']);
});

test('manual adoption never records a new cloud receipt after the live version changes', async () => {
	const proof = hash({ commit: baseline.commit, entries: baseline.entries, identity: baseline.identity });
	let calls = 0;
	await assert.rejects(adoptReleaseBaseline({
		manifest: { ...baseline, proof },
		active: async () => ++calls < 3 ? previous : candidate,
		readBaseline: async () => null, record: async () => {},
		recordProof: async () => assert.fail('unexpected receipt write'),
		cloudEvidence: { version: previous, proof },
	}), /Could not record exact cloud verification/);
});
