import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildPublicBundle } from '../publisher/release-reader.mjs';

// Use Wrangler's locked runtime. No provider credentials or production bindings.
const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = createRequire(require.resolve('wrangler'))('miniflare');
const rootPath = fileURLToPath(new URL('../', import.meta.url));
const prefix = 'diary/private-reader/runtime/';
const origin = 'https://private-reader.invalid';

test('private reader switches only at activation in Workers with an R2 binding', async t => {
	const before = await buildPublicBundle(new Map([['/', 'baseline'], ['/entry/old/', 'old']]));
	const after = await buildPublicBundle(new Map([['/', 'active'], ['/rss.xml', '<rss/>']]));
	const revoked = await buildPublicBundle(new Map([['/', 'revoked']]));
	const runtime = new Miniflare(convertV4MiniflareOptions({ workers: [{
		name: 'private-r2-reader',
		rootPath,
		modules: ['private-r2-reader-worker','release-control','release-reader'].map(name => ({ type: 'ESModule', path: 'publisher/' + name + '.mjs' })),
		modulesRoot: rootPath,
		compatibilityDate: '2026-12-01',
		r2Buckets: { DIARY_RELEASES: 'synthetic-releases' },
		bindings: { DIARY_RELEASE_PREFIX: prefix, DIARY_BASELINE: before.digest },
	}] }));
	t.after(() => runtime.dispose());
	const bucket = await runtime.getR2Bucket('DIARY_RELEASES', 'private-r2-reader');
	for (const bundle of [before, after, revoked]) {
		for (const [digest, bytes] of bundle.objects) {
			await bucket.put(prefix + 'objects/' + digest, bytes);
		}
	}
	const fetch = (path = '/', method = 'GET') => runtime.dispatchFetch(origin + path, { method });
	const journal = (slot, action, bundle) => bucket.put(prefix + 'journal/' + slot + '.json', JSON.stringify({
		slot, time: '2026-12-18T01:15:00.000Z',
		command: { action, id: action + '-' + slot, generation: slot - 1, version: bundle.digest, bundle: bundle.digest },
	}));
	assert.equal(await (await fetch()).text(), 'baseline');
	await journal(1, 'approve', revoked);
	assert.equal(await (await fetch()).text(), 'baseline');
	await journal(2, 'revoke', revoked);
	assert.equal(await (await fetch()).text(), 'baseline');
	await journal(3, 'approve', after);
	await journal(4, 'activate', after);
	assert.equal(await (await fetch()).text(), 'active');
	assert.equal((await fetch('/entry/old/')).status, 404);
	assert.equal((await fetch('/rss.xml')).headers.get('cache-control'), 'no-store');
	assert.equal(await (await fetch('/', 'HEAD')).text(), '');
	assert.equal((await fetch('/', 'POST')).status, 405);
	await bucket.delete(prefix + 'objects/' + after.digest);
	assert.equal((await fetch()).status, 503);
});
