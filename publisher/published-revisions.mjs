const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

function hasPublishedShape(entry) {
	return entry && typeof entry === 'object' && !Array.isArray(entry)
		&& typeof entry.id === 'string' && ID.test(entry.id)
		&& typeof entry.url === 'string' && typeof entry.publishedAt === 'string'
		&& !Number.isNaN(Date.parse(entry.publishedAt));
}

function validRevision(row, original, releaseByRevision) {
	if (!row || typeof row !== 'object' || Array.isArray(row)
		|| typeof row.id !== 'string' || !ID.test(row.id)
		|| row.revisionOf !== original.id
		|| !['Ready', 'Publishing', 'Published'].includes(row.status)
		|| typeof row.version !== 'string' || !row.version || row.authorizedVersion !== row.version
		|| row.validated !== true
		|| typeof row.createdAt !== 'string' || Number.isNaN(Date.parse(row.createdAt))
		|| typeof row.content !== 'string' || !row.content.trim()
		|| typeof row.contentHash !== 'string' || !row.contentHash
		|| row.url !== original.url) return false;

	return releaseByRevision.get(row.id)?.some((release) => release.verified === true
		&& release.sourceVersion === row.version
		&& release.contentHash === row.contentHash
		&& release.entryUrl === original.url) === true;
}

/**
 * Overlay only revisions proven live by a trusted deployment manifest. The caller must
 * pass complete source snapshots, validated public projections, and independently
 * verified deployment evidence; incomplete inputs cannot replace the public baseline.
 */
export function selectPublishedEntries({ publishedEntries, revisions = [], verifiedReleases = [] }) {
	if (!Array.isArray(publishedEntries) || !Array.isArray(revisions) || !Array.isArray(verifiedReleases)) {
		throw new Error('Published archive inputs must be complete arrays.');
	}
	const originals = new Map();
	for (const entry of publishedEntries) {
		if (!hasPublishedShape(entry) || originals.has(entry.id)) throw new Error('Published archive contains an invalid or duplicate entry.');
		originals.set(entry.id, entry);
	}
	const releaseByRevision = new Map();
	for (const release of verifiedReleases) {
		if (!release || typeof release !== 'object' || typeof release.revisionId !== 'string') continue;
		const matches = releaseByRevision.get(release.revisionId) ?? [];
		matches.push(release);
		releaseByRevision.set(release.revisionId, matches);
	}
	const revisionsByOriginal = new Map();
	const seenRevisionIds = new Set();
	for (const row of revisions) {
		if (!row || typeof row !== 'object' || typeof row.id !== 'string') continue;
		if (seenRevisionIds.has(row.id)) throw new Error('Revision snapshot contains duplicate identities.');
		seenRevisionIds.add(row.id);
		const original = originals.get(row.revisionOf);
		if (!original || !validRevision(row, original, releaseByRevision)) continue;
		const candidates = revisionsByOriginal.get(original.id) ?? [];
		candidates.push(row);
		revisionsByOriginal.set(original.id, candidates);
	}

	return [...originals.values()].map((original) => {
		const candidates = revisionsByOriginal.get(original.id) ?? [];
		if (!candidates.length) return original;
		// Notion's creation timestamp is immutable. It prevents a delayed deployment of an
		// older correction from overwriting a newer, already verified correction.
		const current = candidates.sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)
			|| left.id.localeCompare(right.id))[0];
		const publicFields = { content: current.content };
		for (const field of ['title', 'excerpt', 'preview']) {
			if (Object.hasOwn(current, field)) publicFields[field] = current[field];
		}
		return { ...original, ...publicFields, id: original.id, url: original.url, publishedAt: original.publishedAt };
	});
}
