import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { AwsClient } from 'aws4fetch';
import { validCloudReceipt, verificationRequest } from '../publisher/cloud-verification.mjs';
import { adoptReleaseBaseline, deployCodeRelease, PROOF_PATH, VERSION_ID, waitForMergedPr, WORKER } from '../publisher/github-release.mjs';
import { PRIMARY_ORIGIN } from '../src/lib/search-and-sharing.mjs';

const env = process.env;
const account = env.CLOUDFLARE_ACCOUNT_ID;
const token = env.CLOUDFLARE_API_TOKEN;
const bucket = env.DIARY_R2_BUCKET;
const commit = env.GITHUB_SHA;
const githubRepo = 'radenpioneer/gita-diary';
const root = process.cwd();
let checkStep = 'GitHub input';
let checkStatus;
let stagingStep = 'configuration';
let publicStatuses;
const checkOnly = process.argv.length === 3 && process.argv[2] === '--check-cloudflare';
const stageOnly = process.argv.length === 3 && process.argv[2] === '--adopt-and-stage';
const childEnv = Object.fromEntries(['HOME', 'PATH', 'TMPDIR', 'LANG', 'LC_ALL', 'CI'].filter((key) => env[key]).map((key) => [key, env[key]]));

function requireCloudflareConfig() {
	if (env.GITHUB_ACTIONS !== 'true' || env.GITHUB_REPOSITORY !== githubRepo || env.GITHUB_REF !== 'refs/heads/main' ||
		!/^[a-f0-9]{32}$/i.test(account ?? '') || !token) throw new Error('Cloudflare config is unavailable.');
	if (checkOnly || stageOnly ? env.GITHUB_EVENT_NAME !== 'workflow_dispatch'
		: process.argv.length !== 2 || !['push', 'workflow_dispatch', 'schedule'].includes(env.GITHUB_EVENT_NAME)) {
		throw new Error('Invalid release trigger.');
	}
}

function requireStoreConfig() {
	if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket ?? '') ||
		!env.DIARY_R2_ACCESS_KEY || !env.DIARY_R2_SECRET_KEY) throw new Error('Release store config is unavailable.');
}

function bounded(url, options = {}) {
	return fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(15_000) });
}

async function cloud(route, body) {
	if (checkOnly && body) throw new Error('The credentials check is read-only.');
	const response = await bounded(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/${route}`, {
		headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
		...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
	});
	if (!response.ok) {
		if (checkOnly) checkStatus = response.status;
		throw new Error('Cloudflare request failed.');
	}
	const result = await response.json();
	if (result.success !== true) throw new Error('Cloudflare rejected the request.');
	return result.result;
}

async function run(command, args, cwd, extraEnv) {
	await new Promise((resolve, reject) => {
		const child = spawn(command, args, { cwd, env: { ...childEnv, ...extraEnv }, stdio: 'ignore', signal: AbortSignal.timeout(300_000) });
		child.on('error', reject);
		child.on('exit', (code) => code === 0 ? resolve() : reject(new Error('Release subprocess did not complete.')));
	});
}

async function checkPreviewSettings() {
	checkStep = 'preview settings read';
	const subdomain = await cloud(`scripts/${WORKER}/subdomain`);
	if (subdomain?.enabled !== false || subdomain?.previews_enabled !== false) throw new Error('Preview paths must remain disabled.');
}

async function checkPermissions() {
	let allPass = true;
	for (const check of [checkPreviewSettings, active]) {
		checkStatus = undefined;
		try {
			await check();
			console.log(`Cloudflare permission check: ${checkStep} passed.`);
		} catch {
			allPass = false;
			const status = Number.isInteger(checkStatus) ? ` (HTTP ${checkStatus})` : ' (unexpected settings or response)';
			console.error(`Cloudflare permission check: ${checkStep} failed${status}.`);
		}
	}
	if (!allPass) process.exitCode = 1;
}

async function active() {
	checkStep = 'active deployment read';
	const result = await cloud(`scripts/${WORKER}/deployments`);
	if (!Array.isArray(result?.deployments)) throw new Error('Missing live deployment evidence.');
	const current = [...result.deployments].sort((first, next) => Date.parse(next.created_on) - Date.parse(first.created_on))[0];
	if (current?.versions?.length !== 1 || current.versions[0].percentage !== 100 ||
		!VERSION_ID.test(current.versions[0].version_id)) throw new Error('Expected one active version at 100%.');
	return current.versions[0].version_id;
}

function baselineUrl(version, namespace = 'releases') {
	if (!VERSION_ID.test(version) || !['releases', 'verified'].includes(namespace)) throw new Error('Invalid Cloudflare version.');
	return `https://${account}.r2.cloudflarestorage.com/${bucket}/diary/${namespace}/${version}.json`;
}

function textFromHtml(html) {
	return html.replace(/<[^>]*>/g, ' ').replace(/&#(?:39|x27);/gi, "'").replaceAll('&quot;', '"')
		.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&').replace(/\s+/gu, ' ').trim();
}

async function verifyLegacyEmpty(identity) {
	stagingStep = 'live empty archive and identity comparison';
	const [home, archive, about, feed] = await Promise.all(
		['/', '/archive/', '/about/', '/rss.xml'].map((route) => bounded(PRIMARY_ORIGIN + route)),
	);
	publicStatuses = [home, archive, about, feed].map((response) => response.status).join('/');
	if (!home.ok || !archive.ok || !about.ok || (feed.status !== 404 && !feed.ok)) return false;
	if (feed.ok && /<item[\s>]/.test(await feed.text())) return false;
	const [homeHtml, archiveHtml, aboutHtml] = await Promise.all([home.text(), archive.text(), about.text()]);
	if (/href=["'](?:https:\/\/gita\.radenpioneer\.net)?\/entry\//i.test(homeHtml + archiveHtml)) return false;
	const renderedHome = textFromHtml(homeHtml);
	const renderedAbout = textFromHtml(aboutHtml);
	return renderedHome.includes(identity.title) && (!identity.tagline || renderedHome.includes(identity.tagline)) &&
		identity.about.split(/\n\s*\n/).every((paragraph) => renderedAbout.includes(paragraph.replace(/\s+/gu, ' ').trim()));
}

async function github(route, body) {
	const response = await bounded(`https://api.github.com/repos/${githubRepo}/${route}`, {
		headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${env.DIARY_VERIFY_GITHUB_TOKEN}`,
			'User-Agent': 'gita-diary-release', 'Content-Type': 'application/json' },
		...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
	});
	if (!response.ok) throw new Error('GitHub verification transport failed.');
	return response.json();
}

async function mergedPrForCommit() {
	if (!env.DIARY_VERIFY_GITHUB_TOKEN) throw new Error('Cloud verifier credentials missing.');
	return waitForMergedPr({ commit, repo: githubRepo, read: () => github(`commits/${commit}/pulls`) });
}

async function waitForCloudReceipt({ pr, version, proof, r2 }) {
	const { request, receipt } = verificationRequest({ commit, version, proof, runId: env.GITHUB_RUN_ID });
	const { id, created_at } = await github(`issues/${pr}/comments`, { body: request });
	if (!Number.isSafeInteger(id) || !Number.isFinite(Date.parse(created_at))) return false;
	const stop = Date.now() + 420_000;
	while (Date.now() < stop) {
		const comments = await github(`issues/${pr}/comments?per_page=100&since=${encodeURIComponent(created_at)}`);
		const verdict = validCloudReceipt(comments, receipt, id, Date.parse(created_at));
		if (verdict === false) return false;
		if (verdict === true) {
			if (await active() !== version) return false;
			const stored = await r2.fetch(baselineUrl(version, 'verified'), {
				method: 'PUT', headers: { 'If-None-Match': '*', 'Content-Type': 'application/json' },
				body: JSON.stringify({ version, proof }), redirect: 'error', signal: AbortSignal.timeout(15_000),
			});
			return stored.ok;
		}
		await new Promise((resolve) => setTimeout(resolve, 8000));
	}
	return false;
}

async function main() {
	requireCloudflareConfig();
	if (checkOnly) return checkPermissions();
	stagingStep = 'Worker preview settings';
	await checkPreviewSettings();
	stagingStep = 'R2 configuration';
	requireStoreConfig();
	stagingStep = 'GitHub merge association';
	const pr = stageOnly ? undefined : await mergedPrForCommit();
	let promotedHere;
	const r2 = new AwsClient({ accessKeyId: env.DIARY_R2_ACCESS_KEY, secretAccessKey: env.DIARY_R2_SECRET_KEY, service: 's3', region: 'auto' });
	const scratch = await mkdtemp(path.join(tmpdir(), 'diary-code-'));
	const out = `.local/builds/release-code-${randomUUID()}`;
	try {
		const adapters = {
			commit, stageOnly,
			active: async () => { stagingStep = 'active Cloudflare deployment read'; return active(); },
			isLatestMain: async (sha) => {
				stagingStep = 'GitHub main revision check';
				if (env.DIARY_VERIFY_GITHUB_TOKEN) return (await github('git/ref/heads/main')).object?.sha === sha;
				const response = await bounded(`https://api.github.com/repos/${githubRepo}/git/ref/heads/main`, {
					headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'gita-diary-release' },
				});
				if (!response.ok) throw new Error('Could not confirm the tip of main.');
				return (await response.json()).object?.sha === sha;
			},
			readBaseline: async (version) => {
				stagingStep = 'R2 baseline read';
				const response = await r2.fetch(baselineUrl(version), { redirect: 'error', signal: AbortSignal.timeout(15_000) });
				if (response.status === 404) return null;
				if (!response.ok) throw new Error('Release store read failed.');
				return response.json();
			},
			build: async ({ baseline, proof }) => {
				stagingStep = 'static build';
				const snapshot = path.join(scratch, 'approved.json');
				await writeFile(snapshot, JSON.stringify(baseline.entries), { mode: 0o600 });
				await run('npm', ['run', 'build:public'], root, { GITA_DIARY_APPROVED_SNAPSHOT: snapshot,
					GITA_DIARY_BUILD_DIR: out, GITA_DIARY_APPROVED_SITE_IDENTITY_JSON: JSON.stringify(baseline.identity) });
				await mkdir(path.join(scratch, 'public'));
				await cp(out, path.join(scratch, 'public'), { recursive: true });
				await writeFile(path.join(scratch, 'public', PROOF_PATH.slice(1)), JSON.stringify({ proof }));
				await writeFile(path.join(scratch, 'public', '_headers'), '/release-proof.json\n  Cache-Control: no-store\n', { flag: 'wx' });
				await writeFile(path.join(scratch, 'package.json'), JSON.stringify({ name: WORKER, private: true }));
				return scratch;
			},
			upload: async ({ artifact, proof }) => {
				stagingStep = 'inactive Cloudflare upload';
				const message = `diary-code:${proof}:${env.GITHUB_RUN_ID}:${env.GITHUB_RUN_ATTEMPT}`;
				await run(path.join(root, 'node_modules', '.bin', 'cf'), ['workers', 'versions', 'create', './public', '--message', message], artifact,
					{ CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token });
				stagingStep = 'inactive version lookup';
				const listing = await cloud(`scripts/${WORKER}/versions`);
				const matches = listing?.items?.filter((version) => version.annotations?.['workers/message'] === message);
				if (matches?.length !== 1) throw new Error('Could not identify the staged release.');
				return matches[0].id;
			},
			record: async (next) => {
				stagingStep = 'R2 baseline write';
				const response = await r2.fetch(baselineUrl(next.version), {
					method: 'PUT', headers: { 'If-None-Match': '*', 'Content-Type': 'application/json' },
					body: JSON.stringify(next), redirect: 'error', signal: AbortSignal.timeout(15_000),
				});
				if (!response.ok) throw new Error('Immutable manifest write failed.');
			},
			promote: async ({ expected, candidate }) => {
				stagingStep = 'Cloudflare promotion or rollback';
				if (stageOnly) throw new Error('Staging never promotes a version.');
				await checkPreviewSettings();
				if (await active() !== expected) throw new Error('Live deployment changed before promotion.');
				promotedHere = candidate;
				await cloud(`scripts/${WORKER}/deployments`, { strategy: 'percentage', versions: [{ version_id: candidate, percentage: 100 }] });
			},
			verify: async ({ version, proof, required }) => {
				stagingStep = 'independent release proof';
				if (await active() !== version) return false;
				if (promotedHere === version) return required && waitForCloudReceipt({ pr, version, proof, r2 });
				if (!required) return true;
				const confirmed = await r2.fetch(baselineUrl(version, 'verified'), {
					redirect: 'error', signal: AbortSignal.timeout(15_000),
				});
				if (!confirmed.ok) return false;
				const receipt = await confirmed.json();
				return receipt.version === version && receipt.proof === proof;
			},
		};
		if (stageOnly && env.DIARY_BOOTSTRAP_MANIFEST) {
			stagingStep = 'active release and manifest match';
			const cloudEvidence = env.DIARY_BOOTSTRAP_CLOUD_RECEIPT
				? JSON.parse(env.DIARY_BOOTSTRAP_CLOUD_RECEIPT) : undefined;
			await adoptReleaseBaseline({
				...adapters,
				manifest: JSON.parse(env.DIARY_BOOTSTRAP_MANIFEST),
				verifyLegacyEmpty: env.DIARY_BOOTSTRAP_EMPTY_CLOUD_CHECKED === 'true' ? async () => true : verifyLegacyEmpty,
				cloudEvidence,
				recordProof: async ({ version, proof }) => {
					const objectUrl = baselineUrl(version, 'verified');
					const evidence = await r2.fetch(objectUrl, {
						method: 'PUT', headers: { 'If-None-Match': '*', 'Content-Type': 'application/json' },
						body: JSON.stringify({ version, proof }), redirect: 'error', signal: AbortSignal.timeout(15_000),
					});
					if (evidence.ok) return true;
					if (![409, 412].includes(evidence.status)) return false;
					return adapters.verify({ version, proof, required: true });
				},
			});
			console.log('Private release baseline verified and recorded.');
		}
		const result = await deployCodeRelease(adapters);
		if (stageOnly && result !== 'staged' && !(env.DIARY_BOOTSTRAP_MANIFEST && result === 'unchanged')) throw new Error('No independent inactive version could be staged.');
		console.log(`Diary code release: ${result}.`);
	} finally {
		await Promise.all([scratch, out, out + '-cache'].map((directory) => rm(directory, { recursive: true, force: true })));
	}
}

main().catch(() => {
	console.error(checkOnly
		? `Read-only Cloudflare check stopped at ${checkStep}${Number.isInteger(checkStatus) ? ` (HTTP ${checkStatus})` : ''}.`
		: stageOnly
			? `Diary staging stopped at ${stagingStep}${publicStatuses ? ` (public HTTP ${publicStatuses})` : ''}.`
			: `Diary code release stopped at ${stagingStep}. Check providers from the private console.`);
	process.exitCode = 1;
});
