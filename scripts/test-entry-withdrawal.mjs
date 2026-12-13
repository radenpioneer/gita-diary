import assert from 'node:assert/strict';
import test from 'node:test';
import { selectWithdrawalRelease } from '../publisher/entry-withdrawal.mjs';

const entries = [
	{ id: 'entry-one', title: 'Original', content: 'First body.', publishedAt: '2026-12-01T00:00:00.000Z' },
	{ id: 'entry-two', title: 'Corrected', content: 'Current public revision.', publishedAt: '2026-12-02T00:00:00.000Z' },
];

function withdrawal(overrides = {}) {
	return { id: 'entry-one', entryId: 'entry-one', status: 'Withdrawn', version: 'source-v2', authorizedVersion: 'source-v2', ...overrides };
}

const completeSnapshot = (submissions) => ({
	complete: true, snapshotId: 'synthetic-complete-snapshot-2', pagesRead: 1,
	submissionCount: submissions.length, hasMore: false,
});

test('only an explicit, version-authorized withdrawal from a complete source can tombstone an entry', () => {
	for (const candidate of [
		withdrawal({ status: 'Draft' }),
		withdrawal({ authorizedVersion: 'stale-version' }),
		withdrawal({ version: '' }),
		withdrawal({ id: 'revision-one' }),
		withdrawal({ revisionOf: 'entry-one' }),
	]) {
		const result = selectWithdrawalRelease({
			publishedEntries: entries, submissions: [candidate], sourceSnapshot: completeSnapshot([candidate]),
			manifest: { fence: 4, tombstones: [] }, releaseFence: 5,
		});
		assert.deepEqual(result.entries, entries);
		assert.deepEqual(result.manifest.tombstones, []);
	}
	const authorized = selectWithdrawalRelease({
		publishedEntries: entries, submissions: [withdrawal()], sourceSnapshot: completeSnapshot([withdrawal()]),
		manifest: { fence: 4, tombstones: [] }, releaseFence: 5,
	});
	assert.deepEqual(authorized.entries, [entries[1]]);
	assert.deepEqual(authorized.manifest, {
		fence: 5,
		tombstones: [{ entryId: 'entry-one', submissionId: 'entry-one', authorizedVersion: 'source-v2', fence: 5 }],
	});
});

test('missing or partial source reads never authorize removal, while prior tombstones remain effective', () => {
	const existing = { fence: 8, tombstones: [{ entryId: 'entry-one', submissionId: 'entry-one', authorizedVersion: 'source-v2', fence: 7 }] };
	for (const sourceSnapshot of [undefined, { complete: false, snapshotId: 'partial', pagesRead: 1, hasMore: true, submissionCount: 1 }]) {
		const result = selectWithdrawalRelease({
			publishedEntries: entries, submissions: [withdrawal()], sourceSnapshot, manifest: existing, releaseFence: 9,
		});
		assert.deepEqual(result.entries, [entries[1]]);
		assert.deepEqual(result.manifest, existing);
	}
	const malformedCompleteRead = selectWithdrawalRelease({
		publishedEntries: entries, submissions: [withdrawal(), null],
		sourceSnapshot: { complete: true, snapshotId: 'malformed', pagesRead: 1, hasMore: false, submissionCount: 2 },
		manifest: { fence: 4, tombstones: [] }, releaseFence: 5,
	});
	assert.deepEqual(malformedCompleteRead.entries, entries, 'a malformed item invalidates the completeness receipt');
	assert.deepEqual(malformedCompleteRead.manifest.tombstones, []);
	const outage = selectWithdrawalRelease({
		publishedEntries: entries, submissions: [], sourceSnapshot: { complete: true, version: 'next' },
		manifest: existing, releaseFence: 9,
	});
	assert.deepEqual(outage.entries, [entries[1]], 'absence is not withdrawal');
});

test('tombstones fence stale publication replays and cover every revision of the stable entry', () => {
	const manifest = { fence: 12, tombstones: [{ entryId: 'entry-one', submissionId: 'entry-one', authorizedVersion: 'source-v2', fence: 12 }] };
	const replayedRevision = { ...entries[0], content: 'A delayed stale revision is not public again.' };
	const replay = selectWithdrawalRelease({
		publishedEntries: [replayedRevision, entries[1]],
		submissions: [
			{ id: 'entry-one', entryId: 'entry-one', status: 'Published', version: 'source-v1', authorizedVersion: 'source-v1' },
			{ id: 'revision-one', entryId: 'entry-one', revisionOf: 'entry-one', status: 'Published', version: 'revision-v1', authorizedVersion: 'revision-v1' },
		],
		sourceSnapshot: completeSnapshot([
			{ id: 'entry-one', entryId: 'entry-one', status: 'Published', version: 'source-v1', authorizedVersion: 'source-v1' },
			{ id: 'revision-one', entryId: 'entry-one', revisionOf: 'entry-one', status: 'Published', version: 'revision-v1', authorizedVersion: 'revision-v1' },
		]), manifest, releaseFence: 11,
	});
	assert.deepEqual(replay.entries, [entries[1]]);
	assert.deepEqual(replay.manifest, manifest);
	assert.equal(replay.status, 'stale-fence');

	const retainedHistory = [
		{ id: 'entry-one', entryId: 'entry-one', status: 'Withdrawn', version: 'source-v2', authorizedVersion: 'source-v2' },
		{ id: 'revision-one', entryId: 'entry-one', revisionOf: 'entry-one', status: 'Published', version: 'revision-v1', authorizedVersion: 'revision-v1' },
	];
	const removed = selectWithdrawalRelease({
		publishedEntries: entries, submissions: retainedHistory, sourceSnapshot: completeSnapshot(retainedHistory),
		manifest: { fence: 4, tombstones: [] }, releaseFence: 5,
	});
	assert.deepEqual(removed.entries, [entries[1]]);
	assert.deepEqual(retainedHistory[1], {
		id: 'revision-one', entryId: 'entry-one', revisionOf: 'entry-one', status: 'Published', version: 'revision-v1', authorizedVersion: 'revision-v1',
	}, 'withdrawal selection leaves private history inputs unchanged');
});

test('a complete authorized withdrawal removes only an existing stable public ID', () => {
	const result = selectWithdrawalRelease({
		publishedEntries: entries,
		submissions: [withdrawal({ id: 'not-published', entryId: 'not-published' })],
		sourceSnapshot: completeSnapshot([withdrawal({ id: 'not-published', entryId: 'not-published' })]), manifest: { fence: 4, tombstones: [] }, releaseFence: 5,
	});
	assert.deepEqual(result.entries, entries);
	assert.deepEqual(result.manifest.tombstones, []);
});
