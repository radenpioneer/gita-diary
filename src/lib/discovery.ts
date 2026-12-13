import type { DiaryEntry } from './entries';
import { getArchiveYears } from './reading-archive';
import { getEntryLabel } from './entries';
import { DIARY_INDEX_PAGE_SIZE } from './diary-index.js';
import { getApprovedSiteIdentity } from './site-identity.mjs';

function escapeXml(value: string): string {
	const validXmlCharacters = value.replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
	return validXmlCharacters.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
}

function absoluteUrl(site: URL, route: string): string {
	return new URL(route, site).href;
}

function isoUtc(value: string): string {
	return new Date(value).toISOString();
}

export function renderRss(entries: DiaryEntry[], site: URL): string {
	const identity = getApprovedSiteIdentity();
	const items = [...entries]
		.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
		.map((entry) => {
			const title = getEntryLabel(entry);
			const link = absoluteUrl(site, `/entry/${entry.id}/`);
			const description = entry.content.replace(/\s+/g, ' ').trim().slice(0, 500);
			return `    <item>\n      <title>${escapeXml(title)}</title>\n      <link>${escapeXml(link)}</link>\n      <guid isPermaLink="true">${escapeXml(link)}</guid>\n      <pubDate>${new Date(entry.publishedAt).toUTCString()}</pubDate>\n      <description>${escapeXml(description)}</description>\n    </item>`;
		}).join('\n');
	return `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0">\n  <channel>\n    <title>${escapeXml(identity.title)}</title>\n    <link>${escapeXml(site.href)}</link>\n    <description>${escapeXml(identity.tagline || 'Catatan terbaru Gita.')}</description>\n    <language>id</language>${items ? `\n${items}\n` : '\n'}  </channel>\n</rss>\n`;
}

export function renderSitemap(entries: DiaryEntry[], site: URL): string {
	const newest = [...entries].sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))[0];
	const locations = new Map<string, string | undefined>();
	locations.set('/', newest ? isoUtc(newest.publishedAt) : undefined);
	locations.set('/about/', undefined);
	locations.set('/archive/', newest ? isoUtc(newest.publishedAt) : undefined);
	for (const entry of entries) locations.set(`/entry/${entry.id}/`, isoUtc(entry.publishedAt));
	for (const year of getArchiveYears(entries)) {
		locations.set(`/archive/${year.key}/`, undefined);
		for (const month of year.months) {
			locations.set(`/archive/${year.key}/${month.key}/`, undefined);
			for (const day of month.days) locations.set(`/archive/${year.key}/${month.key}/${day.key}/`, undefined);
		}
	}
	const pages = Math.ceil(entries.length / DIARY_INDEX_PAGE_SIZE);
	for (let page = 2; page <= pages; page += 1) locations.set(`/page/${page}/`, newest ? isoUtc(newest.publishedAt) : undefined);
	const urls = [...locations].map(([route, lastmod]) => `  <url>\n    <loc>${escapeXml(absoluteUrl(site, route))}</loc>${lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : ''}\n  </url>`).join('\n');
	return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
