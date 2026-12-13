import { prepareRelease } from './release-validation.mjs';

const MAX_WEBHOOK_BYTES = 64 * 1024;
const SUPPORTED_EVENTS = new Set(['page.created', 'page.properties_updated', 'page.content_updated']);
const encoder = new TextEncoder();

function decodeHex(value) {
	if (typeof value !== 'string' || !/^[a-f\d]{64}$/i.test(value)) return null;
	const bytes = new Uint8Array(value.length / 2);
	for (let index = 0; index < bytes.length; index++) bytes[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16);
	return bytes;
}

/** Verify Notion's HMAC-SHA256 over the exact request body; never parse/re-serialize first. */
export async function verifyNotionWebhookSignature({ body, signature, verificationToken, cryptoImpl = globalThis.crypto }) {
	if (typeof body !== 'string' || typeof verificationToken !== 'string' || !verificationToken || typeof signature !== 'string' || !cryptoImpl?.subtle) return false;
	const match = /^sha256=([a-f\d]{64})$/i.exec(signature);
	const bytes = match && decodeHex(match[1]);
	if (!bytes) return false;
	try {
		const key = await cryptoImpl.subtle.importKey('raw', encoder.encode(verificationToken), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
		return await cryptoImpl.subtle.verify('HMAC', key, bytes, encoder.encode(body));
	} catch {
		return false;
	}
}

function validIsoTime(value) {
	return typeof value === 'string' && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;
}

function adaptersAreComplete(adapters) {
	return adapters && [
		'getCurrentSubmission', 'acquireReleaseLock', 'releaseReleaseLock', 'markPublishing', 'getDeployedVersion', 'buildRelease',
		'deployRelease', 'verifyDeployment', 'markPublished', 'writePrivateFeedback',
	].every((name) => typeof adapters[name] === 'function');
}

function parseEvent(body) {
	try {
		const event = JSON.parse(body);
		if (!event || typeof event !== 'object' || Array.isArray(event) || typeof event.id !== 'string' || !event.id || typeof event.type !== 'string') return null;
		if (!SUPPORTED_EVENTS.has(event.type)) return { ignored: true };
		const pageId = event.entity?.type === 'page' ? event.entity.id : null;
		if (typeof pageId !== 'string' || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(pageId)) return { ignored: true };
		return { id: event.id, pageId };
	} catch {
		return null;
	}
}

function matchesVerifiedRelease(verification, { releaseId, entryUrl, contentHash }) {
	return verification?.ready === true
		&& verification.version === releaseId
		&& verification.contentHash === contentHash
		&& validIsoTime(verification.publishedAt)
		&& Array.isArray(verification.entryUrls)
		&& verification.entryUrls.includes(entryUrl);
}

/**
 * Orchestrate a private, adapter-driven release. No repository writes or live provider
 * calls are made here: production bindings must be supplied explicitly by the caller.
 * Adapter contracts require atomic version claims and immutable deployments, so a failed
 * build/deploy cannot replace the last known-good site.
 */
export async function handleNotionWebhook({ request, verificationToken, adapters }) {
	if (!(request instanceof Request) || request.method !== 'POST' || !adaptersAreComplete(adapters)) return { status: 'rejected', reason: 'invalid-request' };
	if (!verificationToken) return { status: 'retry' };
	const declaredLength = Number(request.headers.get('content-length'));
	if (Number.isFinite(declaredLength) && declaredLength > MAX_WEBHOOK_BYTES) return { status: 'rejected', reason: 'invalid-event' };
	let body;
	try {
		body = await request.text();
	} catch {
		return { status: 'rejected', reason: 'invalid-event' };
	}
	if (encoder.encode(body).byteLength > MAX_WEBHOOK_BYTES) return { status: 'rejected', reason: 'invalid-event' };
	if (!await verifyNotionWebhookSignature({ body, signature: request.headers.get('x-notion-signature'), verificationToken })) return { status: 'rejected', reason: 'unauthorized' };
	const event = parseEvent(body);
	if (!event) return { status: 'rejected', reason: 'invalid-event' };
	if (event.ignored) return { status: 'ignored', reason: 'irrelevant-event' };

	try {
		const current = await adapters.getCurrentSubmission(event.pageId);
		if (!current) return { status: 'ignored', reason: 'unknown-submission' };
		if (current.pageId !== event.pageId || typeof current.version !== 'string' || !current.version || current.authorizedVersion !== current.version) return { status: 'ignored', reason: 'authorization-mismatch' };
		if (!['Ready', 'Publishing'].includes(current.status)) return { status: 'ignored', reason: 'not-ready' };
		const submission = current.submission;
		if (!submission || submission.id !== current.id) return { status: 'retry' };
		const lockKey = `${current.pageId}:${current.version}`;
		const locked = await adapters.acquireReleaseLock({ key: lockKey, leaseSeconds: 300 });
		if (locked !== true) return { status: 'ignored', reason: 'release-in-progress' };
		try {
			const claimed = await adapters.markPublishing({ pageId: current.pageId, expectedVersion: current.version });
			if (claimed !== true) return { status: 'retry' };

			const gate = await prepareRelease({
				submissions: [{ ...submission, status: 'Ready', version: current.version }],
				authorizedVersions: { [submission.id]: current.authorizedVersion },
				privateTerms: Array.isArray(adapters.privateTerms) ? adapters.privateTerms : [],
				validator: adapters.validator,
				privateFeedback: async ({ status, feedback }) => adapters.writePrivateFeedback({ pageId: current.pageId, expectedVersion: current.version, status, feedback }),
			});
			if (gate.state !== 'ready') return { status: 'retry' };
			if (gate.feedback.length) return { status: 'needs-revision' };
			if (gate.entries.length !== 1) return { status: 'retry' };

			const authorizedSubmission = gate.entries[0];
			const contentHash = await digest(JSON.stringify(authorizedSubmission));
			const deployed = await adapters.getDeployedVersion();
			if (deployed?.contentHash === contentHash && deployed.entryUrl === authorizedSubmission.url && typeof deployed.version === 'string') {
				const verification = await adapters.verifyDeployment({ deployment: { version: deployed.version, url: deployed.deploymentUrl }, expectedVersion: deployed.version, entryUrl: authorizedSubmission.url });
				if (matchesVerifiedRelease(verification, { releaseId: deployed.version, entryUrl: authorizedSubmission.url, contentHash })) {
					const publishedAt = verification.publishedAt;
					const saved = await adapters.markPublished({ pageId: current.pageId, expectedVersion: current.version, version: current.version, url: authorizedSubmission.url, publishedAt });
					return saved === true ? { status: 'published', version: current.version, url: authorizedSubmission.url } : { status: 'retry' };
				}
			}

			const build = await adapters.buildRelease({ authorizedSubmission, expectedVersion: current.version, contentHash });
			if (!build || typeof build.releaseId !== 'string' || !build.releaseId || build.contentHash !== contentHash || !build.artifact || build.entryUrl !== authorizedSubmission.url) return { status: 'retry' };
			const deployment = await adapters.deployRelease({ artifact: build.artifact, releaseId: build.releaseId, contentHash });
			if (!deployment || typeof deployment.version !== 'string' || deployment.version !== build.releaseId || typeof deployment.deploymentId !== 'string' || !deployment.deploymentId) return { status: 'retry' };
			const verification = await adapters.verifyDeployment({ deployment, expectedVersion: build.releaseId, entryUrl: authorizedSubmission.url });
			if (!matchesVerifiedRelease(verification, { releaseId: build.releaseId, entryUrl: authorizedSubmission.url, contentHash })) return { status: 'retry' };
			const publishedAt = verification.publishedAt;
			const saved = await adapters.markPublished({ pageId: current.pageId, expectedVersion: current.version, version: current.version, url: authorizedSubmission.url, publishedAt });
			return saved === true ? { status: 'published', version: current.version, url: authorizedSubmission.url } : { status: 'retry' };
		} finally {
			try { await adapters.releaseReleaseLock({ key: lockKey }); } catch { /* Expiring lock is a recovery fallback. */ }
		}
	} catch {
		// Do not return provider diagnostics, draft text, signatures, or credentials.
		return { status: 'retry' };
	}
}

async function digest(value) {
	const bytes = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(value));
	return `sha256:${[...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}
