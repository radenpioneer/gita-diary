import { randomUUID } from 'node:crypto';
import { VERSION_ID } from './github-release.mjs';

const ownerId = 7355835;
const commitPattern = /^[a-f0-9]{40}$/;
const proofPattern = /^[a-f0-9]{64}$/;
export const REQUEST_PREFIX = 'GITA_DIARY_VERIFY_REQUEST_V1';
export const RECEIPT_PREFIX = 'GITA_DIARY_VERIFY_RECEIPT_V1';

export function verificationRequest({ commit, version, proof, runId, nonce = randomUUID() }) {
	if (!commitPattern.test(commit) || !VERSION_ID.test(version) || !proofPattern.test(proof) ||
		!VERSION_ID.test(nonce) || !/^\d{1,20}$/.test(runId)) throw new Error('Invalid verification request.');
	const binding = [commit, version, proof, nonce, runId].join(' ');
	return { request: REQUEST_PREFIX + ' ' + binding, receipt: RECEIPT_PREFIX + ' ' + binding };
}

export function validCloudReceipt(comments, receipt, requestCommentId, notBefore) {
	if (!Array.isArray(comments) || !Number.isSafeInteger(requestCommentId) || !Number.isFinite(notBefore)) return null;
	for (const comment of comments) {
		if (comment?.user?.id !== ownerId || comment.user.login !== 'radenpioneer' ||
			comment.id <= requestCommentId || !Number.isSafeInteger(comment.id) ||
			Date.parse(comment.created_at) < notBefore || !Number.isFinite(Date.parse(comment.created_at))) continue;
		if (comment.body === receipt + ' PASS') return true;
		if (comment.body === receipt + ' FAIL') return false;
	}
	return null;
}
