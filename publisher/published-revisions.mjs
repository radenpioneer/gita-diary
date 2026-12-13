const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const EDITORIAL_FIELDS = ['title', 'content', 'excerpt', 'preview'];

function isTimestamp(value) {
	return typeof value === 'string' && !Number.isNaN(Date.parse(value));
}

/** Explicit, deterministic public entry shape. Internal manifest fields never escape. */
export function projectPublishedEntry(entry) {
	if (!entry || typeof entry !== 'object' || Array.isArray(entry)
		|| typeof entry.id !== 'string' || !ID.test(entry.id)
		|| typeof entry.url !== 'string' || !entry.url
		|| !isTimestamp(entry.publishedAt)
		|| typeof entry.content !== 'string' || !entry.content.trim()) return null;
	const projection = { id: entry.id, url: entry.url, publishedAt: entry.publishedAt };
	for (const field of EDITORIAL_FIELDS) {
		if (!Object.hasOwn(entry, field)) {
			if (field === 'content') return null;
			continue;
		}
		if (typeof entry[field] !== 'string' || (field === 'content' && !entry[field].trim())) return null;
		projection[field] = entry[field];
	}
	return projection;
}

function canonicalProjection(projection) {
	const expected = projectPublishedEntry(projection);
	if (!expected) return null;
	const suppliedKeys = Object.keys(projection).sort();
	const expectedKeys = Object.keys(expected).sort();
	if (suppliedKeys.length !== expectedKeys.length || suppliedKeys.some((key, index) => key !== expectedKeys[index])) return null;
	return JSON.stringify(expected);
}

function promotedRevisionIsNewer(promoted, candidate) {
	if (!promoted) return true;
	return candidate.id !== promoted.revisionId && Date.parse(candidate.createdAt) > Date.parse(promoted.createdAt);
}

function validRevision(row, original, releaseByRevision) {
	if (!row || typeof row !== 'object' || Array.isArray(row)) return false;
	const projection = projectPublishedEntry({
		id: original.id,
		url: original.url,
		publishedAt: original.publishedAt,
		...Object.fromEntries(EDITORIAL_FIELDS.filter((field) => Object.hasOwn(row, field)).map((field) => [field, row[field]])),
	});
	if (typeof row.id !== 'string' || !ID.test(row.id)
		|| row.revisionOf !== original.id
		|| !['Ready', 'Publishing', 'Published'].includes(row.status)
		|| typeof row.version !== 'string' || !row.version || row.authorizedVersion !== row.version
		|| row.validated !== true
		|| !isTimestamp(row.createdAt)
		|| typeof row.content !== 'string' || !row.content.trim()
		|| row.url !== original.url || !projection) return false;

	const serializedProjection = JSON.stringify(projection);
	return releaseByRevision.get(row.id)?.some((release) => release.verified === true
		&& release.sourceVersion === row.version
		&& release.entryUrl === original.url
		&& canonicalProjection(release.publicProjection) === serializedProjection) === true;
}

/**
 * Overlay only revisions proven live by a trusted deployment manifest. The promoted
 * revision manifest is immutable release metadata, kept separate from public entries;
 * its creation time prevents stale snapshots from replaying older history.
 */
export function selectPublishedArchive({ publishedEntries, promotedRevisions = [], revisions = [], verifiedReleases = [] }) {
	if (!Array.isArray(publishedEntries) || !Array.isArray(promotedRevisions) || !Array.isArray(revisions) || !Array.isArray(verifiedReleases)) {
		throw new Error('Published archive inputs must be complete arrays.');
	}
	const originals = new Map();
	for (const entry of publishedEntries) {
		const projection = projectPublishedEntry(entry);
		if (!projection || originals.has(entry.id)) throw new Error('Published archive contains an invalid or duplicate entry.');
		originals.set(entry.id, projection);
	}
	const promotedByEntry = new Map();
	for (const promoted of promotedRevisions) {
		if (!promoted || typeof promoted !== 'object' || !originals.has(promoted.entryId)
			|| typeof promoted.revisionId !== 'string' || !ID.test(promoted.revisionId)
			|| !isTimestamp(promoted.createdAt) || promotedByEntry.has(promoted.entryId)) {
			throw new Error('Published archive revision manifest is invalid.');
		}
		promotedByEntry.set(promoted.entryId, promoted);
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
		if (!original || !promotedRevisionIsNewer(promotedByEntry.get(original.id), row)
			|| !validRevision(row, original, releaseByRevision)) continue;
		const candidates = revisionsByOriginal.get(original.id) ?? [];
		candidates.push(row);
		revisionsByOriginal.set(original.id, candidates);
	}

	const nextPromotedRevisions = [];
	const entries = [...originals.values()].map((original) => {
		const candidates = revisionsByOriginal.get(original.id) ?? [];
		if (!candidates.length) {
			const promoted = promotedByEntry.get(original.id);
			if (promoted) nextPromotedRevisions.push(promoted);
			return projectPublishedEntry(original);
		}
		// Notion's creation timestamp is immutable. It prevents a delayed deployment of an
		// older correction from overwriting a newer, already verified correction.
		const current = candidates.sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt)
			|| left.id.localeCompare(right.id))[0];
		nextPromotedRevisions.push({ entryId: original.id, revisionId: current.id, createdAt: current.createdAt });
		const next = {
			id: original.id,
			url: original.url,
			publishedAt: original.publishedAt,
			...Object.fromEntries(EDITORIAL_FIELDS.filter((field) => Object.hasOwn(current, field)).map((field) => [field, current[field]])),
			promotedRevisionId: current.id,
			promotedRevisionCreatedAt: current.createdAt,
		};
		return projectPublishedEntry(next);
	});
	return { entries, promotedRevisions: nextPromotedRevisions };
}

export function selectPublishedEntries(input) {
	return selectPublishedArchive(input).entries;
}
