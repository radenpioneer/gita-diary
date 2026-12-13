const FEEDBACK = Object.freeze({
	privateIdentity: 'Periksa kembali naskah: ada nama atau identitas pribadi yang perlu disamarkan.',
	privateDetails: 'Periksa kembali naskah: ada informasi pribadi atau rahasia yang perlu dihapus atau disamarkan.',
	unsafeMarkup: 'Periksa kembali naskah: format aktif atau markup tidak diizinkan.',
	invalidLink: 'Periksa kembali naskah: tautan tidak valid atau tidak aman.',
	settingsMarkup: 'Periksa kembali pengaturan: format aktif atau markup tidak diizinkan.',
	metadataPrivacy: 'Periksa kembali metadata: ada informasi pribadi yang perlu disamarkan.',
	staleVersion: 'Versi naskah berubah setelah izin publikasi. Periksa kembali, lalu tandai Ready lagi.',
});

const ACTIVE_MARKUP = /<\/?[a-z][^>]*>|<!--[\s\S]*?-->|\]\(\s*(?:javascript|data|vbscript):/i;
const PRIVATE_DETAIL = /\b(?:confidential|rahasia|private exchange|percakapan pribadi|rekening|password|kata sandi|nomor kartu|alamat rumah|gaji|utang|pinjaman|omzet|laba|invoice)\b|(?:Rp|IDR|USD|\$)\s?\d[\d.,]*/i;
const EMAIL_OR_PHONE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|(?:\+?\d[\d\s().-]{7,}\d)/i;

function safeJson(value) {
	try { return JSON.stringify(value ?? ''); } catch { return ''; }
}

function linkIsSafe(value) {
	if (typeof value !== 'string' || !value.trim()) return false;
	try {
		const parsed = new URL(value);
		return parsed.protocol === 'https:' && Boolean(parsed.hostname) && !parsed.username && !parsed.password;
	} catch { return false; }
}

function validateSubmission(submission, privateTerms) {
	for (const field of ['title', 'content', 'excerpt', 'preview']) {
		const value = submission[field];
		if (value == null) continue;
		if (typeof value !== 'string') return { code: 'unsafeMarkup', field };
		if (ACTIVE_MARKUP.test(value)) return { code: 'unsafeMarkup', field };
	}
	if (submission.url != null && !linkIsSafe(submission.url)) return { code: 'invalidLink', field: 'url' };
	const settings = safeJson(submission.settings);
	if (ACTIVE_MARKUP.test(settings)) return { code: 'settingsMarkup', field: 'settings' };
	const metadata = safeJson(submission.metadata);
	if (ACTIVE_MARKUP.test(metadata)) return { code: 'unsafeMarkup', field: 'metadata' };
	if (privateTerms.some((term) => typeof term === 'string' && term.trim() && [submission.title, submission.content, submission.excerpt, submission.preview].some((value) => typeof value === 'string' && value.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase())))) return { code: 'privateIdentity', field: 'text' };
	if (PRIVATE_DETAIL.test([submission.title, submission.content, submission.excerpt, submission.preview, metadata, settings].join('\n'))) return { code: 'privateDetails', field: 'text' };
	if (EMAIL_OR_PHONE.test([submission.title, submission.content, submission.excerpt, submission.preview].filter(Boolean).join('\n'))) return { code: 'privateIdentity', field: 'text' };
	if (privateTerms.some((term) => typeof term === 'string' && term.trim() && metadata.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase()))) return { code: 'metadataPrivacy', field: 'metadata' };
	return null;
}

/**
 * Fail-closed release gate. `authorizedVersions` must be captured from the explicit
 * Ready authorization; callers must refresh the source version before invoking it.
 * Validator and feedback writer failures are technical retries, never rejections.
 */
export async function prepareRelease({ submissions, authorizedVersions, privateTerms = [], validator = validateSubmission, privateFeedback = async () => {} }) {
	if (!Array.isArray(submissions) || !authorizedVersions || typeof authorizedVersions !== 'object' || !Array.isArray(privateTerms) || typeof validator !== 'function' || typeof privateFeedback !== 'function') {
		return { state: 'retry', entries: [], feedback: [] };
	}
	const entries = [];
	const feedback = [];
	for (const submission of submissions) {
		if (!submission || submission.status !== 'Ready') continue;
		const version = authorizedVersions[submission.id];
		let code;
		if (typeof version !== 'string' || !version || version !== submission.version) code = 'staleVersion';
		else {
			try {
				const finding = await validator(submission, privateTerms);
				if (finding !== null && (!finding || typeof finding.code !== 'string' || !FEEDBACK[finding.code])) return { state: 'retry', entries: [], feedback: [] };
				code = finding?.code;
			} catch {
				return { state: 'retry', entries: [], feedback: [] };
			}
		}
		if (code) {
			const message = FEEDBACK[code];
			if (!message) return { state: 'retry', entries: [], feedback: [] };
			const item = { submissionId: submission.id, status: 'Needs Revision', feedback: message };
			try { await privateFeedback(item); } catch { return { state: 'retry', entries: [], feedback: [] }; }
			feedback.push(item);
			continue;
		}
		entries.push({ id: submission.id, title: submission.title, content: submission.content, url: submission.url, excerpt: submission.excerpt, preview: submission.preview, metadata: submission.metadata, settings: submission.settings });
	}
	return { state: 'ready', entries, feedback };
}

export const privacyCheckLimitations = 'Automated checks only detect configured terms and recognizable patterns. They cannot reliably infer every identity, context, sensitive implication, or re-identification risk. A pass is not a guarantee of privacy; exclude or generalize uncertain details before authorizing publication.';
