import type { DiaryEntry } from './entries';

const jakartaDate = new Intl.DateTimeFormat('en', {
	timeZone: 'Asia/Jakarta',
	year: 'numeric',
	month: '2-digit',
	day: '2-digit',
});

export type ArchiveDay = { key: string; label: string; entries: DiaryEntry[] };
export type ArchiveMonth = { key: string; label: string; days: ArchiveDay[] };
export type ArchiveYear = { key: string; months: ArchiveMonth[] };

export function getWibDateKey(value: string): string {
	const parts = Object.fromEntries(jakartaDate.formatToParts(new Date(value)).map((part) => [part.type, part.value]));
	return parts.year + '-' + parts.month + '-' + parts.day;
}

export function getArchiveYears(entries: DiaryEntry[]): ArchiveYear[] {
	const years = new Map<string, Map<string, Map<string, DiaryEntry[]>>>();
	for (const entry of entries) {
		const [year, month, day] = getWibDateKey(entry.publishedAt).split('-');
		const yearMonths = years.get(year) ?? new Map<string, Map<string, DiaryEntry[]>>();
		const monthDays = yearMonths.get(month) ?? new Map<string, DiaryEntry[]>();
		const dayEntries = monthDays.get(day) ?? [];
		dayEntries.push(entry);
		monthDays.set(day, dayEntries);
		yearMonths.set(month, monthDays);
		years.set(year, yearMonths);
	}
	return [...years.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([year, months]) => ({
		key: year,
		months: [...months.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([month, days]) => ({
			key: month,
			label: new Intl.DateTimeFormat('id-ID', { month: 'long', timeZone: 'Asia/Jakarta' })
				.format(new Date(year + '-' + month + '-01T12:00:00+07:00')),
			days: [...days.entries()].sort(([a], [b]) => b.localeCompare(a)).map(([day, dayEntries]) => ({
				key: day,
				label: new Intl.DateTimeFormat('id-ID', {
					day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta',
				}).format(new Date(year + '-' + month + '-' + day + 'T12:00:00+07:00')),
				entries: dayEntries.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)),
			})),
		})),
	}));
}

export function getEntryNavigation(entries: DiaryEntry[]) {
	const ordered = [...entries].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
	return new Map(ordered.map((entry, index) => [
		entry.id,
		{ previous: ordered[index + 1], next: ordered[index - 1] },
	]));
}

export function archivePath(year: string, month?: string, day?: string): string {
	return ['/archive', year, month, day].filter(Boolean).join('/');
}
