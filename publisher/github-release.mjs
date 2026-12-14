import { createHash } from 'node:crypto';
import { PRIMARY_ORIGIN } from '../src/lib/search-and-sharing.mjs';
import { validateSiteIdentity } from '../src/lib/site-identity.mjs';
import { parseEntrySnapshot } from '../src/lib/entry-snapshot.mjs';

export const WORKER = 'gita-diary';
export const PROOF_PATH = '/release-proof.json';
export const VERSION_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const COMMIT = /^[0-9a-f]{40}$/;
const PROOF = /^[0-9a-f]{64}$/;

export function hash(value) {
	return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// GitHub may not immediately associate the push with its squash-merged PR.
export async function waitForMergedPr({ commit, repo, read, pause = ms => new Promise(resolve => setTimeout(resolve, ms)) }) {
	if (!COMMIT.test(commit)) throw new Error('Invalid release commit.');
	for (const delay of [0, 2_000, 4_000, 8_000]) {
		if (delay) await pause(delay);
		const prs = await read();
		if (!Array.isArray(prs)) throw new Error('Invalid merge association response.');
		const matches = prs.filter(p => p?.merged_at && p.base?.ref === 'main' &&
			p.base.repo?.full_name === repo && p.merge_commit_sha === commit &&
			Number.isSafeInteger(p.number) && p.number > 0);
		if (matches.length === 1) return matches[0].number;
		if (matches.length > 1) throw new Error('Merge association is ambiguous.');
	}
	throw new Error('Cloud verification requires an exact merged PR.');
}

export function parseBaseline(value, activeVersion) {
	if (!VERSION_ID.test(activeVersion) || value?.worker !== WORKER || value.origin !== PRIMARY_ORIGIN ||
		value.version !== activeVersion || !COMMIT.test(value.commit) || !Array.isArray(value.entries) ||
		(value.proof !== undefined && !PROOF.test(value.proof))) {
		throw new Error('Missing or invalid baseline for the active deployment.');
	}
	const identity = validateSiteIdentity(value.identity);
	if (!identity.valid) throw new Error('Active baseline identity invalid.');
	const entries = parseEntrySnapshot(JSON.stringify(value.entries));
	if (value.proof && value.proof !== hash({ commit: value.commit, entries, identity: identity.settings })) {
		throw new Error('Approved archive no longer matches its immutable release proof.');
	}
	if (value.entries.some((entry) => Object.keys(entry).some((key) => !['id', 'title', 'content', 'publishedAt'].includes(key)))) {
		throw new Error('Active baseline contains unpublished fields.');
	}
	return { worker: WORKER, origin: PRIMARY_ORIGIN, version: activeVersion, commit: value.commit, identity: identity.settings, entries, ...(value.proof ? { proof: value.proof } : {}) };
}

/** Code releases only rebuild the active approved snapshot. There is no Notion client on this path. */
export async function deployCodeRelease({ commit, active, readBaseline, build, upload, record, verify, promote, isLatestMain, stageOnly = false }) {
	if (!COMMIT.test(commit)) throw new Error('Invalid release commit.');
	if (!await isLatestMain(commit)) return 'stale';
	const initialVersion = await active();
	const baseline = parseBaseline(await readBaseline(initialVersion), initialVersion);
	if (baseline.proof && !await verify({ version: initialVersion, proof: baseline.proof, required: true })) {
		throw new Error('Current public release proof could not be verified.');
	}
	if (baseline.commit === commit) {
		if (!baseline.proof && !await verify({ version: initialVersion, required: false })) {
			throw new Error('Current live release could not be verified.');
		}
		return 'unchanged';
	}
	const proof = hash({ commit, entries: baseline.entries, identity: baseline.identity });
	const artifact = await build({ baseline, proof });
	if (!await isLatestMain(commit) || await active() !== initialVersion) return 'stale';
	const candidate = await upload({ artifact, proof, previousVersion: initialVersion });
	if (!VERSION_ID.test(candidate) || candidate === initialVersion) throw new Error('Cloudflare did not return an inactive candidate.');
	const next = { ...baseline, version: candidate, commit, proof };
	await record(next);
	if (!await isLatestMain(commit) || await active() !== initialVersion) return 'stale';
	if (stageOnly) return 'staged';
	try { await promote({ expected: initialVersion, candidate }); }
	catch {
		// The provider may have accepted the promotion even if the response was lost.
		if (await active() !== candidate) throw new Error('Cloudflare promotion did not complete.');
	}
	let confirmed = false;
	try { confirmed = await verify({ version: candidate, proof, required: true }); } catch { /* fail closed and roll back below */ }
	if (!confirmed) {
		// Roll back only a deployment we can still prove is ours.
		if (await active() === candidate) await promote({ expected: candidate, candidate: initialVersion });
		throw new Error('Cloudflare release not verified.');
	}
	return 'deployed';
}

export async function adoptReleaseBaseline({ manifest, active, readBaseline, record, verifyLegacyEmpty, verify, cloudEvidence, recordProof }) {
	const version = await active();
	const baseline = parseBaseline(manifest, version);
	if (baseline.proof) {
		if (cloudEvidence !== undefined) {
			if (!cloudEvidence || Object.keys(cloudEvidence).length !== 2 ||
				cloudEvidence.version !== version || cloudEvidence.proof !== baseline.proof ||
				typeof recordProof !== 'function') throw new Error('Cloud receipt does not match the exact active manifest.');
		} else if (!await verify({ version, proof: baseline.proof, required: true })) {
			throw new Error('Active release proof is different.');
		}
	} else if (baseline.entries.length || !await verifyLegacyEmpty(baseline.identity)) {
		throw new Error('Only a verified empty shell may be adopted without a public version proof.');
	}
	if (!baseline.proof && cloudEvidence !== undefined) throw new Error('Cloud receipt requires a public release proof.');
	const existing = await readBaseline(version);
	if (existing && hash(parseBaseline(existing, version)) !== hash(baseline)) {
		throw new Error('Existing immutable baseline is different.');
	}
	if (await active() !== version) throw new Error('Deployment changed before baseline adoption.');
	if (!existing) await record(baseline);
	if (cloudEvidence && (await active() !== version || !await recordProof({ version, proof: baseline.proof }))) {
		throw new Error('Could not record exact cloud verification for the active release.');
	}
	return existing ? 'unchanged' : 'adopted';
}
