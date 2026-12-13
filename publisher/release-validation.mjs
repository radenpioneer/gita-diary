const FEEDBACK = Object.freeze({
	privateIdentity: 'Periksa kembali naskah: ada nama atau identitas pribadi yang perlu disamarkan.',
	privateDetails: 'Periksa kembali naskah: ada informasi pribadi atau rahasia yang perlu dihapus atau disamarkan.',
	unsafeMarkup: 'Periksa kembali naskah: format aktif atau markup tidak diizinkan.',
	invalidLink: 'Periksa kembali naskah: tautan tidak valid atau tidak aman.',
	settingsMarkup: 'Periksa kembali pengaturan: format aktif atau markup tidak diizinkan.',
	metadataPrivacy: 'Periksa kembali metadata: ada informasi pribadi yang perlu disamarkan.',
	staleVersion: 'Versi naskah berubah setelah izin publikasi. Periksa kembali, lalu tandai Ready lagi.',
	invalidBody: 'Periksa kembali naskah: isi harus berupa teks dan tidak boleh kosong.',
	invalidId: 'Pengiriman ditahan karena identitas naskah tidak valid. Coba lagi nanti.',
	unsupportedFields: 'Pengiriman ditahan karena ada data yang belum didukung untuk publikasi.',
});

const SETTINGS_KEYS = new Set(['title', 'tagline', 'accentColor', 'favicon', 'dotAppearance', 'headerNote', 'footerNote']);

const ACTIVE_MARKUP = /<\/?[a-z][^>]*>|<!--[\s\S]*?-->|\]\(\s*(?:javascript|data|vbscript):/i;
const PRIVATE_DETAIL = /\b(?:confidential|rahasia|private exchange|percakapan pribadi|rekening|password|kata sandi|nomor kartu|alamat rumah|gaji|utang|pinjaman|omzet|laba|invoice)\b|(?:Rp|IDR|USD|\$)\s?\d[\d.,]*/i;
const EMAIL_OR_PHONE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|(?:\+?\d[\d\s().-]{7,}\d)/i;

function safeJson(value) {
	try { return JSON.stringify(value ?? ''); } catch { return ''; }
}

function isPlainObject(value) {
	return value !== null && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
}

function linkIsSafe(value) {
	if (typeof value !== 'string' || !value.trim()) return false;
	try {
		const parsed = new URL(value);
		return parsed.protocol === 'https:' && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
	} catch { return false; }
}

function validateSubmission(submission, privateTerms) {
	if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(submission.id)) return { code: 'invalidId', field: 'id' };
	if (typeof submission.content !== 'string' || !submission.content.trim()) return { code: 'invalidBody', field: 'content' };
	for (const field of ['title', 'content', 'excerpt', 'preview']) {
		const value = submission[field];
		if (value == null) continue;
		if (typeof value !== 'string') return { code: 'unsafeMarkup', field };
		if (ACTIVE_MARKUP.test(value)) return { code: 'unsafeMarkup', field };
	}
	if (!linkIsSafe(submission.url)) return { code: 'invalidLink', field: 'url' };
	if (!isPlainObject(submission.settings) || Object.keys(submission.settings).some((key) => !SETTINGS_KEYS.has(key)) || Object.values(submission.settings).some((value) => typeof value !== 'string')) return { code: 'unsupportedFields', field: 'settings' };
	if (!/^#[\da-f]{6}$/i.test(submission.settings.accentColor ?? '#000000')) return { code: 'unsupportedFields', field: 'settings' };
	if (submission.settings.favicon != null && !((submission.settings.favicon.startsWith('/') && !submission.settings.favicon.startsWith('//') && !submission.settings.favicon.includes('\\') && !submission.settings.favicon.split('/').includes('..')) || linkIsSafe(submission.settings.favicon))) return { code: 'invalidLink', field: 'settings' };
	if (!isPlainObject(submission.metadata) || Object.keys(submission.metadata).some((key) => key !== 'publishedAt') || typeof submission.metadata.publishedAt !== 'string' || Number.isNaN(Date.parse(submission.metadata.publishedAt)) || new Date(submission.metadata.publishedAt).toISOString().replace('.000Z', 'Z') !== submission.metadata.publishedAt) return { code: 'unsupportedFields', field: 'metadata' };
	const settings = safeJson(submission.settings);
	if (ACTIVE_MARKUP.test(settings)) return { code: 'settingsMarkup', field: 'settings' };
	const metadata = safeJson(submission.metadata);
	if (ACTIVE_MARKUP.test(metadata)) return { code: 'unsafeMarkup', field: 'metadata' };
	let decodedUrl;
	try { decodedUrl = decodeURIComponent(submission.url); } catch { return { code: 'invalidLink', field: 'url' }; }
	const allFields = [submission.title, submission.content, submission.excerpt, submission.preview, decodedUrl, ...Object.values(submission.settings)].filter((value) => typeof value === 'string').join('\n');
	if (privateTerms.some((term) => typeof term === 'string' && term.trim() && allFields.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase()))) return { code: 'privateIdentity', field: 'text' };
	if (PRIVATE_DETAIL.test(allFields)) return { code: 'privateDetails', field: 'text' };
	if (EMAIL_OR_PHONE.test(allFields)) return { code: 'privateIdentity', field: 'text' };
	return null;
}

/**
 * Fail-closed release gate. `authorizedVersions` must be captured from the explicit
 * Ready authorization; callers must refresh the source version before invoking it.
 * Validator and feedback writer failures are technical retries, never rejections.
 */
export async function prepareRelease({ submissions, authorizedVersions, privateTerms = [], validator = validateSubmission, privateFeedback }) {
	if (!Array.isArray(submissions) || !authorizedVersions || typeof authorizedVersions !== 'object' || !Array.isArray(privateTerms) || typeof validator !== 'function' || (privateFeedback !== undefined && typeof privateFeedback !== 'function')) {
		return { state: 'retry', entries: [], feedback: [] };
	}
	const entries = [];
	const feedback = [];
	for (const submission of submissions) {
		if (!submission || submission.status !== 'Ready') continue;
		if (typeof submission.id !== 'string' || !Object.hasOwn(authorizedVersions, submission.id)) return { state: 'retry', entries: [], feedback: [] };
		const version = authorizedVersions[submission.id];
		let code;
		if (typeof version !== 'string' || !version || version !== submission.version) code = 'staleVersion';
		else {
			try {
				const finding = await validator(submission, privateTerms);
				if (finding !== null && (!finding || typeof finding.code !== 'string' || !Object.hasOwn(FEEDBACK, finding.code))) return { state: 'retry', entries: [], feedback: [] };
				code = finding?.code;
			} catch {
				return { state: 'retry', entries: [], feedback: [] };
			}
		}
		if (code) {
			if (!Object.hasOwn(FEEDBACK, code)) return { state: 'retry', entries: [], feedback: [] };
			const message = FEEDBACK[code];
			const item = { submissionId: submission.id, status: 'Needs Revision', feedback: message };
			if (!privateFeedback) return { state: 'retry', entries: [], feedback: [] };
			try { await privateFeedback(item); } catch { return { state: 'retry', entries: [], feedback: [] }; }
			feedback.push(item);
			continue;
		}
		entries.push({ id: submission.id, title: submission.title, content: submission.content, url: submission.url, excerpt: submission.excerpt, preview: submission.preview, metadata: submission.metadata, settings: submission.settings });
	}
	return { state: 'ready', entries, feedback };
}

export const privacyCheckLimitations = 'Automated checks only detect configured terms and recognizable patterns. They cannot reliably infer every identity, context, sensitive implication, or re-identification risk. A pass is not a guarantee of privacy; exclude or generalize uncertain details before authorizing publication.';
