const opaqueId = /^[A-Za-z0-9_-]{1,64}$/;

/** The renderer and card generator consume the same immutable, projected snapshot. */
export function parseEntrySnapshot(json) {
	const input = JSON.parse(json);
	if (!Array.isArray(input)) throw new Error('Diary fixture must be an array.');
	const entries = input.map((entry, index) => {
		if (
			!entry || typeof entry !== 'object' ||
			typeof entry.id !== 'string' || !opaqueId.test(entry.id) ||
			typeof entry.content !== 'string' || !entry.content.trim() ||
			typeof entry.publishedAt !== 'string' || Number.isNaN(Date.parse(entry.publishedAt)) ||
			(entry.title !== undefined && typeof entry.title !== 'string')
		) throw new Error(`Diary fixture entry ${index + 1} is invalid.`);

		return {
			id: entry.id,
			...(entry.title?.trim() ? { title: entry.title.trim() } : {}),
			content: entry.content,
			publishedAt: entry.publishedAt,
		};
	});
	if (new Set(entries.map(({ id }) => id)).size !== entries.length) {
		throw new Error('Diary fixture entries must have distinct IDs.');
	}
	return entries.sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));
}
