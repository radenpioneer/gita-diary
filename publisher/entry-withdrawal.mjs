const ENTRY_ID = /^[A-Za-z0-9_-]{1,64}$/;

function version(value) {
	return typeof value === 'string' && value.length > 0 && value.length <= 200 && !/\s/.test(value);
}

function publicEntry(value) {
	if (!value || typeof value !== 'object' || Array.isArray(value)
		|| typeof value.id !== 'string' || !ENTRY_ID.test(value.id)
		|| typeof value.content !== 'string' || !value.content.trim()
		|| typeof value.publishedAt !== 'string' || Number.isNaN(Date.parse(value.publishedAt))
		|| (Object.hasOwn(value, 'title') && typeof value.title !== 'string')) return null;
	return {
		id: value.id,
		...(value.title?.trim() ? { title: value.title.trim() } : {}),
		content: value.content,
		publishedAt: value.publishedAt,
	};
}

function checkedManifest(value) {
	if (!value || typeof value !== 'object' || Array.isArray(value)
		|| !Number.isSafeInteger(value.fence) || value.fence < 0 || !Array.isArray(value.tombstones)) {
		throw new Error('Withdrawal manifest is invalid.');
	}
	const seen = new Set();
	const tombstones = value.tombstones.map((item) => {
		if (!item || typeof item !== 'object' || Array.isArray(item)
			|| typeof item.entryId !== 'string' || !ENTRY_ID.test(item.entryId)
			|| typeof item.submissionId !== 'string' || !item.submissionId
			|| !version(item.authorizedVersion)
			|| !Number.isSafeInteger(item.fence) || item.fence < 1 || item.fence > value.fence
			|| seen.has(item.entryId)) throw new Error('Withdrawal manifest is invalid.');
		seen.add(item.entryId);
		return { entryId: item.entryId, submissionId: item.submissionId, authorizedVersion: item.authorizedVersion, fence: item.fence };
	});
	return { fence: value.fence, tombstones };
}

function completeRead(snapshot, submissions) {
	return snapshot?.complete === true
		&& typeof snapshot.snapshotId === 'string' && snapshot.snapshotId.length > 0
		&& Number.isSafeInteger(snapshot.pagesRead) && snapshot.pagesRead > 0
		&& snapshot.hasMore === false
		&& Number.isSafeInteger(snapshot.submissionCount) && snapshot.submissionCount === submissions.length
		&& submissions.every((item) => item && typeof item === 'object' && !Array.isArray(item)
			&& typeof item.id === 'string' && item.id.length > 0
			&& typeof item.entryId === 'string' && ENTRY_ID.test(item.entryId)
			&& typeof item.status === 'string');
}

function applyTombstones(entries, manifest) {
	const removed = new Set(manifest.tombstones.map(({ entryId }) => entryId));
	return entries.filter((entry) => !removed.has(entry.id));
}

/**
 * Select a staged public archive after explicit withdrawals. Persist `manifest` only
 * after the corresponding deployment is verified; its tombstones permanently fence
 * delayed publication events for those stable entry IDs.
 */
export function selectWithdrawalRelease({ publishedEntries, submissions, sourceSnapshot, manifest, releaseFence }) {
	if (!Array.isArray(publishedEntries)) throw new Error('Published archive must be a complete array.');
	const baseline = publishedEntries.map((entry) => {
		const projection = publicEntry(entry);
		if (!projection) throw new Error('Published archive contains an invalid entry.');
		return projection;
	});
	if (new Set(baseline.map(({ id }) => id)).size !== baseline.length) throw new Error('Published archive contains duplicate stable IDs.');
	const currentManifest = checkedManifest(manifest);
	const visibleBaseline = applyTombstones(baseline, currentManifest);
	if (!Array.isArray(submissions) || !completeRead(sourceSnapshot, submissions)) {
		return { entries: visibleBaseline, manifest: currentManifest, status: 'incomplete-source' };
	}
	if (!Number.isSafeInteger(releaseFence) || releaseFence <= currentManifest.fence) {
		return { entries: visibleBaseline, manifest: currentManifest, status: 'stale-fence' };
	}

	const stableIds = new Set(baseline.map(({ id }) => id));
	const byEntry = new Map(currentManifest.tombstones.map((item) => [item.entryId, item]));
	const seenSubmissionIds = new Set();
	for (const submission of submissions) {
		if (seenSubmissionIds.has(submission.id)) throw new Error('Complete source snapshot contains duplicate submission IDs.');
		seenSubmissionIds.add(submission.id);
		// Withdrawal belongs to the canonical original entry, never a detached revision.
		// A current version must still carry Gita's explicit Withdrawn authorization.
		if (submission.status !== 'Withdrawn' || submission.id !== submission.entryId
			|| Object.hasOwn(submission, 'revisionOf') || !stableIds.has(submission.entryId)
			|| !version(submission.version) || submission.version !== submission.authorizedVersion) continue;
		if (!byEntry.has(submission.entryId)) {
			byEntry.set(submission.entryId, {
				entryId: submission.entryId,
				submissionId: submission.id,
				authorizedVersion: submission.authorizedVersion,
				fence: releaseFence,
			});
		}
	}

	const nextManifest = { fence: releaseFence, tombstones: [...byEntry.values()] };
	return { entries: applyTombstones(baseline, nextManifest), manifest: nextManifest, status: 'ready' };
}
