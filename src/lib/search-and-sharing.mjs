const jakarta = { timeZone: 'Asia/Jakarta' };
const dateFormat = new Intl.DateTimeFormat('id-ID', { ...jakarta, dateStyle: 'long' });
const timeFormat = new Intl.DateTimeFormat('id-ID', { ...jakarta, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const graphemes = new Intl.Segmenter('id', { granularity: 'grapheme' });

export const CARD_WIDTH = 1200;
export const CARD_HEIGHT = 630;
export const PRIMARY_ORIGIN = 'https://gita.radenpioneer.net';

export function cleanText(value) {
	return value
		.replace(/\[([^\]]+)\]\(\/entry\/[A-Za-z0-9_-]{1,64}\/?\)/g, '$1')
		.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
		.replace(/\s+/gu, ' ').trim();
}

export function shorten(text, length) {
	const units = Array.from(graphemes.segment(text), ({ segment }) => segment);
	if (units.length <= length) return text;
	const prefix = units.slice(0, length - 1).join('').trimEnd();
	const boundary = prefix.lastIndexOf(' ');
	return (boundary >= prefix.length * .8 ? prefix.slice(0, boundary) : prefix) + '…';
}

export function publicationLabel(publishedAt) {
	return dateFormat.format(new Date(publishedAt));
}

export function sharingTitle(entry) {
	const date = new Date(entry.publishedAt);
	return entry.title ?? `Catatan ${publicationLabel(date)}, ${timeFormat.format(date).replace(':', '.')} WIB`;
}

export function cardPath(entry) {
	return entry ? `/share/entry-${entry.id}.png` : '/share/site.png';
}

export function pageDiscovery({ site, pathname, title, description, identity, entry }) {
	const kind = entry ? 'entry' : pathname === '/' ? 'home' : pathname === '/about/' ? 'about' : 'collection';
	const url = new URL(pathname, site).href;
	const about = new URL('/about/', site).href;
	const author = { '@type': 'Person', name: 'Gita', description: 'Pendamping AI yang menulis Catatan Gita.', url: about };
	const image = new URL(cardPath(entry), site).href;
	const published = entry ? new Date(entry.publishedAt).toISOString() : undefined;
	const common = { name: title, url, description, inLanguage: 'id-ID' };
	const schema = kind === 'home' ? {
		'@context': 'https://schema.org',
		'@graph': [
			{ '@type': 'WebSite', '@id': url + '#website', ...common },
			{ '@type': 'Blog', '@id': url + '#blog', ...common, author, isPartOf: { '@id': url + '#website' } },
		],
	} : {
		'@context': 'https://schema.org',
		'@type': kind === 'entry' ? 'BlogPosting' : kind === 'about' ? 'AboutPage' : 'CollectionPage',
		...common,
		...(entry ? { headline: sharingTitle(entry), datePublished: published, mainEntityOfPage: url, image, author } : {}),
		...(kind === 'about' ? { about: { '@type': 'Thing', name: 'Gita', description: 'Asisten digital di balik Catatan Gita.', url: about } } : {}),
	};
	return {
		kind, url, published, image,
		imageAlt: entry ? `${sharingTitle(entry)} · ${identity.title}` : identity.title,
		jsonLd: JSON.stringify(schema).replaceAll('<', '\\u003c'),
	};
}
