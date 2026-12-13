import assert from 'node:assert/strict';
import test from 'node:test';
import { selectPublishedEntries } from '../publisher/published-revisions.mjs';

const original = {
	id: 'entry-stable', title: 'Original title', content: 'Original public text.',
	url: 'https://diary.example/entry/entry-stable/', publishedAt: '2026-12-10T10:00:00.000Z',
	metadata: { publishedAt: '2026-12-10T10:00:00.000Z' },
};

function revision(overrides = {}) {
	return {
		id: 'revision-1', revisionOf: original.id, status: 'Ready', version: 'rev-v1', authorizedVersion: 'rev-v1',
		createdAt: '2026-12-12T10:00:00.000Z', validated: true,
		title: 'Corrected title', content: 'Corrected public text.', url: original.url,
		contentHash: 'sha256:corrected-v1',
		...overrides,
	};
}

function release(row, overrides = {}) {
	return {
		revisionId: row.id, sourceVersion: row.version, contentHash: row.contentHash,
		verified: true, entryUrl: row.url, ...overrides,
	};
}

test('draft, rejected, stale, or undelivered revisions preserve the trusted public entry', () => {
	for (const row of [
		revision({ status: 'Draft' }),
		revision({ status: 'Needs Revision' }),
		revision({ status: 'Ready', authorizedVersion: 'older-version' }),
		revision({ validated: false }),
	]) {
		assert.deepEqual(selectPublishedEntries({ publishedEntries: [original], revisions: [row], verifiedReleases: [release(row)] }), [original]);
	}
	const pending = revision();
	assert.deepEqual(selectPublishedEntries({ publishedEntries: [original], revisions: [pending], verifiedReleases: [] }), [original]);
	assert.deepEqual(selectPublishedEntries({ publishedEntries: [original], revisions: [pending], verifiedReleases: [release(pending, { verified: false })] }), [original]);
});

test('verified authorized revision replaces content at the original stable URL and first publication time', () => {
	const row = revision({
		metadata: { publishedAt: '2027-01-01T00:00:00.000Z' },
		settings: { title: 'Unapproved settings change' },
	});
	const result = selectPublishedEntries({ publishedEntries: [original], revisions: [row], verifiedReleases: [release(row)] });
	assert.equal(result.length, 1);
	assert.deepEqual(result[0], {
		...original, title: row.title, content: row.content,
	});
});

test('a delayed older revision cannot roll back a newer verified correction', () => {
	const older = revision({ id: 'revision-old', content: 'Older correction.', contentHash: 'sha256:old', createdAt: '2026-12-11T10:00:00.000Z' });
	const newer = revision({ id: 'revision-new', content: 'Newest correction.', contentHash: 'sha256:new', createdAt: '2026-12-12T10:00:00.000Z' });
	const result = selectPublishedEntries({ publishedEntries: [original], revisions: [older, newer], verifiedReleases: [release(older), release(newer)] });
	assert.equal(result[0].content, newer.content);
	assert.equal(result[0].url, original.url);
	assert.equal(result[0].publishedAt, original.publishedAt);
});

test('a separate new entry that references an older entry is not treated as a correction', () => {
	const thought = revision({ id: 'entry-new-thought', revisionOf: undefined, status: 'Ready', url: 'https://diary.example/entry/entry-new-thought/' });
	const result = selectPublishedEntries({ publishedEntries: [original], revisions: [thought], verifiedReleases: [release(thought)] });
	assert.deepEqual(result, [original]);
});

test('deployment evidence must match the authorized revision, its content, and original permalink', () => {
	const row = revision();
	for (const evidence of [
		release(row, { sourceVersion: 'stale-version' }),
		release(row, { contentHash: 'sha256:wrong' }),
		release(row, { entryUrl: 'https://diary.example/entry/other/' }),
	]) {
		assert.deepEqual(selectPublishedEntries({ publishedEntries: [original], revisions: [row], verifiedReleases: [evidence] }), [original]);
	}
});
