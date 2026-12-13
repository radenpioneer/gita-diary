import { parseEntrySnapshot } from './entry-snapshot.mjs';


export type DiaryEntry = {
	id: string;
	title?: string;
	content: string;
	publishedAt: string;
};

export function isPublicBuild(): boolean {
	return process.env.GITA_DIARY_BUILD_MODE === 'public-approved';
}

export async function getEntries(): Promise<DiaryEntry[]> {
	return parseEntrySnapshot(process.env.GITA_DIARY_FIXTURE_JSON ?? '[]');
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
