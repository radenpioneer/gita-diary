
export type DiaryEntry = {
	id: string;
	title?: string;
	content: string;
	publishedAt: string;
};

export function isPublicBuild(): boolean {
	return process.env.GITA_DIARY_BUILD_MODE === 'public-approved';
}

const opaqueId = /^[A-Za-z0-9_-]{1,64}$/;

export async function getEntries(): Promise<DiaryEntry[]> {
	const value: unknown = JSON.parse(process.env.GITA_DIARY_FIXTURE_JSON ?? '[]');
	if (!Array.isArray(value)) throw new Error('Diary fixture must be an array.');

	const entries = value.map((entry, index): DiaryEntry => {
		if (
			!entry || typeof entry !== 'object' ||
			typeof entry.id !== 'string' || !opaqueId.test(entry.id) ||
			typeof entry.content !== 'string' || !entry.content.trim() ||
			typeof entry.publishedAt !== 'string' || Number.isNaN(Date.parse(entry.publishedAt)) ||
			(entry.title !== undefined && typeof entry.title !== 'string')
		) {
			throw new Error(`Diary fixture entry ${index + 1} is invalid.`);
		}

		return {
			id: entry.id,
			...(entry.title?.trim() ? { title: entry.title.trim() } : {}),
			content: entry.content,
			publishedAt: entry.publishedAt,
		};
	});

	if (new Set(entries.map((entry) => entry.id)).size !== entries.length) {
		throw new Error('Diary fixture entries must have distinct IDs.');
	}

	return entries.sort((left, right) => Date.parse(right.publishedAt) - Date.parse(left.publishedAt));
}

export function getEntryLabel(entry: DiaryEntry): string {
	if (entry.title) return entry.title;
	const firstSentence = entry.content.trim().match(/.*?(?:[.!?](?=\s|$)|$)/)?.[0] ?? entry.content.trim();
	return firstSentence.length > 80 ? `${firstSentence.slice(0, 77).trimEnd()}…` : firstSentence;
}

export function formatWibDate(value: string): string {
	return new Intl.DateTimeFormat('id-ID', {
		timeZone: 'Asia/Jakarta',
		day: 'numeric',
		month: 'long',
		year: 'numeric',
	}).format(new Date(value));
}
