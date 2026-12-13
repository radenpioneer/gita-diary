import assert from 'node:assert/strict';
import test from 'node:test';
import { projectPublishedEntry, selectPublishedArchive, selectPublishedEntries } from '../publisher/published-revisions.mjs';

const original = {
	id: 'entry-stable', title: 'Original title', content: 'Original public text.',
	url: 'https://diary.example/entry/entry-stable/', publishedAt: '2026-12-10T10:00:00.000Z',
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
		revisionId: row.id, sourceVersion: row.version,
		verified: true, entryUrl: row.url,
		publicProjection: projectPublishedEntry({
			id: row.revisionOf ?? row.id,
			url: row.url,
			publishedAt: original.publishedAt,
			...Object.fromEntries(['title', 'content', 'excerpt', 'preview'].filter((key) => Object.hasOwn(row, key)).map((key) => [key, row[key]])),
		}),
		...overrides,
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
		unknownPublicField: 'Must not enter output.',
	});
	const result = selectPublishedEntries({ publishedEntries: [original], revisions: [row], verifiedReleases: [release(row)] });
	assert.equal(result.length, 1);
	assert.deepEqual(result[0], {
		...original, title: row.title, content: row.content,
	});
});

test('a delayed older revision cannot roll back a newer verified correction in one snapshot', () => {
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
	const proof = release(row);
	const modified = revision({ content: 'Changed after the verified release.' });
	for (const evidence of [
		release(row, { sourceVersion: 'stale-version' }),
		release(row, { entryUrl: 'https://diary.example/entry/other/' }),
	]) {
		assert.deepEqual(selectPublishedEntries({ publishedEntries: [original], revisions: [row], verifiedReleases: [evidence] }), [original]);
	}
	// A stale hash field is not proof. The immutable manifest projection must match the
	// exact candidate text, so changed content or title cannot hitchhike on old evidence.
	assert.deepEqual(selectPublishedEntries({ publishedEntries: [original], revisions: [modified], verifiedReleases: [proof] }), [original]);
	const changedTitle = revision({ title: 'Changed title after release.' });
	assert.deepEqual(selectPublishedEntries({ publishedEntries: [original], revisions: [changedTitle], verifiedReleases: [proof] }), [original]);
});

test('malformed optional text fields are rejected and arbitrary metadata never enters output', () => {
	const row = revision({ title: 42, metadata: { publishedAt: '2099-01-01T00:00:00Z' }, internal: 'hidden' });
	assert.deepEqual(selectPublishedEntries({ publishedEntries: [original], revisions: [row], verifiedReleases: [release(row)] }), [original]);
	const baseline = { ...original, metadata: { secret: 'must not escape' }, internal: 'must not escape' };
	const result = selectPublishedEntries({ publishedEntries: [baseline] });
	assert.deepEqual(result, [original]);
});

test('an immutable promoted baseline ignores a delayed stale revision snapshot', () => {
	const newest = revision({ id: 'revision-new', content: 'Newest correction text.', title: 'Newest correction.' });
	const promoted = selectPublishedArchive({ publishedEntries: [original], revisions: [newest], verifiedReleases: [release(newest)] });
	assert.deepEqual(promoted.entries, [{ ...original, title: newest.title, content: newest.content }]);
	assert.deepEqual(promoted.promotedRevisions, [{ entryId: original.id, revisionId: newest.id, createdAt: newest.createdAt }]);
	const stale = revision({ id: 'revision-old', content: 'Old correction.', createdAt: '2026-12-11T10:00:00.000Z' });
	const editedPromotedPage = revision({ id: newest.id, version: 'rev-v2', authorizedVersion: 'rev-v2', content: 'Unpromoted edit.' });
	const result = selectPublishedArchive({
		publishedEntries: promoted.entries, promotedRevisions: promoted.promotedRevisions,
		revisions: [stale, editedPromotedPage], verifiedReleases: [release(stale), release(editedPromotedPage)],
	});
	assert.deepEqual(result.entries, promoted.entries);
	assert.deepEqual(result.promotedRevisions, promoted.promotedRevisions);
});
