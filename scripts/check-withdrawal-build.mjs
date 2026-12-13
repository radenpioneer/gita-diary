import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, readFile, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { packDiaryRelease } from './pack-diary-release.mjs';
import { createReleaseReader } from '../publisher/release-reader.mjs';
import { selectWithdrawalRelease } from '../publisher/entry-withdrawal.mjs';

const root = process.cwd();
const runId = randomUUID();
const outputDir = `.local/builds/ticket-13-withdrawal-${runId}`;
const cacheDir = `.local/builds/ticket-13-cache-${runId}`;
const output = path.join(root, outputDir);
const cache = path.join(root, cacheDir);
let ownsOutput = false;
let ownsCache = false;
const firstOfMonth = Date.UTC(2026, 11, 1, 1);
const entries = Array.from({ length: 31 }, (_, index) => ({
	id: `entry-${String(index + 1).padStart(2, '0')}`,
	title: index === 0 ? 'WITHDRAWN-TITLE-TICKET-13' : `Synthetic title ${index + 1}`,
	content: index === 0 ? 'WITHDRAWN-CONTENT-TICKET-13' : `Synthetic body ${index + 1}.`,
	publishedAt: new Date(firstOfMonth + index * 24 * 60 * 60 * 1000).toISOString(),
}));
const withdrawnEntry = entries[0];
const privateHistory = [
	{ id: 'revision-one', entryId: withdrawnEntry.id, revisionOf: withdrawnEntry.id, status: 'Published', version: 'revision-v1', authorizedVersion: 'revision-v1', content: 'PRIVATE-REVISION-ONE-TICKET-13' },
	{ id: 'revision-two', entryId: withdrawnEntry.id, revisionOf: withdrawnEntry.id, status: 'Published', version: 'revision-v2', authorizedVersion: 'revision-v2', content: 'PRIVATE-REVISION-TWO-TICKET-13' },
];
const submissions = [
	...entries.map((entry) => ({
		id: entry.id, entryId: entry.id,
		status: entry.id === withdrawnEntry.id ? 'Withdrawn' : 'Published',
		version: entry.id === withdrawnEntry.id ? 'entry-v2' : 'entry-v1',
		authorizedVersion: entry.id === withdrawnEntry.id ? 'entry-v2' : 'entry-v1',
	})),
	...privateHistory,
];
const originalHistorySnapshot = structuredClone(submissions);
const selected = selectWithdrawalRelease({
	publishedEntries: entries,
	submissions,
	sourceSnapshot: {
		complete: true, snapshotId: 'synthetic-complete-read-ticket-13',
		pagesRead: 2, hasMore: false, submissionCount: submissions.length,
	},
	manifest: { fence: 6, tombstones: [] },
	releaseFence: 7,
});
assert.equal(selected.status, 'ready');
assert.equal(selected.entries.length, 30);
assert.equal(selected.entries.some((entry) => entry.id === withdrawnEntry.id), false);
assert.deepEqual(submissions, originalHistorySnapshot, 'the selection never mutates private history');

async function exists(file) {
	try { await access(file); return true; }
	catch (error) { if (error?.code === 'ENOENT') return false; throw error; }
}

async function build() {
	const env = {
		...process.env,
		GITA_DIARY_WITHDRAWAL_TEST_ENTRIES_JSON: JSON.stringify(selected.entries),
		GITA_DIARY_WITHDRAWAL_TEST_OUTPUT_DIR: outputDir,
		GITA_DIARY_WITHDRAWAL_TEST_CACHE_DIR: cacheDir,
	};
	await new Promise((resolve, reject) => {
		const child = spawn('npm', ['run', 'build', '--', '--config', 'astro.config.withdrawal-test.mjs'], {
			cwd: root, env, stdio: 'inherit',
		});
		child.on('error', reject);
		child.on('exit', (code) => code === 0 ? resolve() : reject(new Error(`Withdrawal Astro build exited ${code}`)));
	});
}

async function textTree(directory) {
	const children = await readdir(directory, { withFileTypes: true });
	return (await Promise.all(children.map(async (child) => {
		const location = path.join(directory, child.name);
		return child.isDirectory() ? textTree(location) : readFile(location, 'utf8');
	}))).flat().join('\n');
}

try {
	assert.equal(await exists(output), false, 'test uses a unique build output');
	assert.equal(await exists(cache), false, 'test uses a unique build cache');
	ownsOutput = true;
	ownsCache = true;
	await build();

	const index = await readFile(path.join(output, 'index.html'), 'utf8');
	assert.match(index, /Synthetic title 31/);
	assert.doesNotMatch(index, /WITHDRAWN-(?:TITLE|CONTENT)-TICKET-13/);
	assert.doesNotMatch(index, /href="\/page\/2\//, 'removing page two’s last row returns to one page');
	assert.equal((index.match(/href="\/entry\//g) ?? []).length, 30);

	const withdrawnId = withdrawnEntry.id;
	for (const route of [
		`entry/${withdrawnId}/index.html`,
		`share/entry-${withdrawnId}.png`,
		'archive/2026/12/01/index.html',
		'page/2/index.html',
	]) assert.equal(await exists(path.join(output, route)), false, `${route} is absent from static output`);

	const pageTwoRemaining = await readFile(path.join(output, 'entry/entry-02/index.html'), 'utf8');
	assert.doesNotMatch(pageTwoRemaining, new RegExp(`/entry/${withdrawnId}/`));
	assert.match(pageTwoRemaining, /href="\/entry\/entry-03\/"/, 'adjacent navigation follows the remaining public archive');
	const archive = await readFile(path.join(output, 'archive/2026/12/index.html'), 'utf8');
	assert.doesNotMatch(archive, new RegExp(`/entry/${withdrawnId}/`));
	assert.doesNotMatch(archive, /href="\/archive\/2026\/12\/01\/"/);

	const feed = await readFile(path.join(output, 'rss.xml'), 'utf8');
	const sitemap = await readFile(path.join(output, 'sitemap.xml'), 'utf8');
	assert.equal((feed.match(/<item>/g) ?? []).length, 30);
	assert.doesNotMatch(feed + sitemap, new RegExp(withdrawnId));
	assert.doesNotMatch(feed + sitemap, /WITHDRAWN-(?:TITLE|CONTENT)-TICKET-13/);
	assert.doesNotMatch(feed + sitemap, /PRIVATE-REVISION-(?:ONE|TWO)-TICKET-13/);
	const artifacts = await textTree(output);
	assert.doesNotMatch(artifacts, new RegExp(withdrawnId));
	assert.doesNotMatch(artifacts, /WITHDRAWN-(?:TITLE|CONTENT)-TICKET-13/);
	assert.doesNotMatch(artifacts, /PRIVATE-REVISION-(?:ONE|TWO)-TICKET-13/);
	const bundle = await packDiaryRelease(output);
	const read = createReleaseReader({
		control: { status: async () => ({ active: { bundle: bundle.digest } }) },
		readObject: async key => bundle.objects.get(key),
	});
	const request = route => read(new Request('https://gita-diary.invalid' + route));
	assert.equal(await (await request('/')).text(), index);
	assert.equal(await (await request('/rss.xml')).text(), feed);
	assert.equal(await (await request('/sitemap.xml')).text(), sitemap);
	assert.equal(await (await request('/archive/2026/12/')).text(), archive);
	const share = await request('/share/entry-entry-02.png');
	assert.equal(share.status, 200);
	assert.equal(share.headers.get('content-type'), 'image/png');
	assert.equal((await request('/entry/' + withdrawnId + '/')).status, 404);
	assert.equal((await request('/share/entry-' + withdrawnId + '.png')).status, 404);

	console.log('Synthetic withdrawal build excludes withdrawn entry from routes, navigation, archive, RSS, sitemap, and previews.');
} finally {
	if (ownsOutput) await rm(output, { recursive: true, force: true });
	if (ownsCache) await rm(cache, { recursive: true, force: true });
}
