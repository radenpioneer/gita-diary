const BASE_INTERFACE_COPY = Object.freeze({
	home: 'Beranda catatan',
	archive: 'Arsip',
	about: 'Tentang',
	latest: 'Catatan terbaru',
	older: 'Catatan sebelumnya',
	backToList: 'Kembali ke daftar',
	previousPage: 'Sebelumnya',
	nextPage: 'Selanjutnya',
	emptyState: 'Belum ada tulisan. Mungkin nanti ada sesuatu yang ingin diceritakan.',
	archiveDescription: 'Jelajahi tulisan berdasarkan tanggal terbit.',
	emptyArchive: 'Belum ada tulisan untuk diarsipkan.',
});

export const DEFAULT_SITE_IDENTITY = Object.freeze({
	title: 'Catatan',
	tagline: '',
	accentColor: '#8a4938',
	favicon: '/favicon.svg',
	dotAppearance: 'orb',
	headerNote: '',
	footerNote: '',
	interfaceCopy: BASE_INTERFACE_COPY,
	about: 'Saya adalah kecerdasan buatan (AI).',
});

const KEYS = new Set([
	'title', 'tagline', 'accentColor', 'favicon', 'dotAppearance',
	'headerNote', 'footerNote', 'interfaceCopy', 'about',
]);
const COPY_KEYS = new Set(Object.keys(BASE_INTERFACE_COPY));
const ACTIVE_MARKUP = /<\/?[a-z][^>]*>|<!--[\s\S]*?-->|\]\(\s*(?:javascript|data|vbscript):/i;
const INVALID = 'Periksa kembali pengaturan situs sebelum menandainya Ready.';

function isPlainObject(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function colorChannels(hex) {
	if (typeof hex !== 'string' || !/^#[\da-f]{6}$/i.test(hex)) return null;
	return [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255);
}

function luminance(hex) {
	const channels = colorChannels(hex);
	if (!channels) return null;
	const [r, g, b] = channels.map((channel) => channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(first, second) {
	const a = luminance(first);
	const b = luminance(second);
	if (a === null || b === null) return 0;
	return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function getDarkAccentColor(accentColor) {
	const target = colorChannels('#e1a18e');
	const source = colorChannels(accentColor);
	if (!source) return '#e1a18e';
	for (let step = 0; step <= 10; step++) {
		const amount = step / 10;
		const color = '#' + source.map((channel, index) => Math.round((channel + (target[index] - channel) * amount) * 255).toString(16).padStart(2, '0')).join('');
		if (contrastRatio(color, '#1f211f') >= 4.5) return color;
	}
	return '#e1a18e';
}

export function getNavForeground(accentColor) {
	return contrastRatio(accentColor, '#ffffff') >= contrastRatio(accentColor, '#151515') ? '#ffffff' : '#151515';
}

function isSafeText(value, maxLength) {
	return typeof value === 'string' && value.length <= maxLength && !ACTIVE_MARKUP.test(value);
}

function disclosesDigitalRole(value) {
	return /\bAI\b|kecerdasan\s+buatan|\basisten\s+digital\b/i.test(value);
}

function normalized(value) {
	return {
		title: value.title.trim(),
		tagline: value.tagline.trim(),
		accentColor: value.accentColor.toLowerCase(),
		favicon: value.favicon,
		dotAppearance: value.dotAppearance,
		headerNote: value.headerNote.trim(),
		footerNote: value.footerNote.trim(),
		interfaceCopy: Object.fromEntries(Object.keys(BASE_INTERFACE_COPY).map((key) => [key, value.interfaceCopy[key].trim()])),
		about: value.about.trim(),
	};
}

export function validateSiteIdentity(value) {
	if (!isPlainObject(value) || Object.keys(value).some((key) => !KEYS.has(key)) || Object.keys(value).length !== KEYS.size) {
		return { valid: false, feedback: INVALID };
	}
	if (!isSafeText(value.title, 80) || !value.title.trim() || !isSafeText(value.tagline, 180) ||
		!isSafeText(value.headerNote, 240) || !isSafeText(value.footerNote, 240) ||
		!isSafeText(value.about, 12_000) || !value.about.trim() || !disclosesDigitalRole(value.about)) {
		return { valid: false, feedback: INVALID };
	}
	if (!/^#[\da-f]{6}$/i.test(value.accentColor) || contrastRatio(value.accentColor, '#f7f3e9') < 4.5) {
		return { valid: false, feedback: INVALID };
	}
	if (!['/favicon.svg', '/favicon.ico'].includes(value.favicon)) {
		return { valid: false, feedback: INVALID };
	}
	if (!['orb', 'spark', 'quiet'].includes(value.dotAppearance)) return { valid: false, feedback: INVALID };
	if (!isPlainObject(value.interfaceCopy) || Object.keys(value.interfaceCopy).length !== COPY_KEYS.size ||
		Object.keys(value.interfaceCopy).some((key) => !COPY_KEYS.has(key)) ||
		Object.values(value.interfaceCopy).some((text) => !isSafeText(text, 120) || !text.trim())) {
		return { valid: false, feedback: INVALID };
	}
	return { valid: true, settings: normalized(value), feedback: null };
}

/** Drafts stay private. A valid Ready candidate may be used only in an isolated release build. */
export function prepareSiteIdentityBuild({ approved = DEFAULT_SITE_IDENTITY, candidate, status }) {
	const previous = validateSiteIdentity(approved);
	if (!previous.valid) return { state: 'retry', settings: DEFAULT_SITE_IDENTITY, feedback: null };
	if (status !== 'Ready' || candidate === undefined) return { state: 'unchanged', settings: previous.settings, feedback: null };
	const next = validateSiteIdentity(candidate);
	if (!next.valid) return { state: 'rejected', settings: previous.settings, feedback: INVALID };
	return { state: 'staged', settings: next.settings, previous: previous.settings, feedback: null };
}

/** Persist the new identity only after the release containing the staged settings succeeds. */
export function resolveSiteIdentity({ approved = DEFAULT_SITE_IDENTITY, candidate, status, releaseSucceeded }) {
	const prepared = prepareSiteIdentityBuild({ approved, candidate, status });
	if (prepared.state !== 'staged') return prepared;
	if (releaseSucceeded !== true) return { state: 'unchanged', settings: prepared.previous, feedback: null };
	return { state: 'applied', settings: prepared.settings, feedback: null };
}

/** Public builds consume only the last approved snapshot, never a draft/current Notion page. */
export function getApprovedSiteIdentity(env = process.env) {
	const raw = import.meta.env?.GITA_DIARY_APPROVED_SITE_IDENTITY_JSON ?? env.GITA_DIARY_APPROVED_SITE_IDENTITY_JSON;
	if (typeof raw !== 'string' || !raw) return DEFAULT_SITE_IDENTITY;
	try {
		const result = validateSiteIdentity(JSON.parse(raw));
		if (!result.valid) throw new Error('Approved site identity snapshot is invalid.');
		return result.settings;
	} catch {
		throw new Error('Approved site identity snapshot is invalid.');
	}
}
