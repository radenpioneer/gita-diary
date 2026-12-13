import assert from 'node:assert/strict';
import test from 'node:test';
import { createReleaseControl } from '../publisher/release-control.mjs';
import { buildPublicBundle, createReleaseReader } from '../publisher/release-reader.mjs';

test('reader exposes only the active release, including withdrawal across all surfaces', async () => {
	const old = await buildPublicBundle(new Map([
		['/', 'Synthetic current index'],
		['/entry/fictional/', 'Synthetic public page'],
		['/rss.xml', '<rss>Synthetic public page</rss>'],
		['/sitemap.xml', '<urlset>/entry/fictional/</urlset>'],
	]));
	const withdrawal = await buildPublicBundle(new Map([
		['/', 'Synthetic index after withdrawal'],
		['/rss.xml', '<rss/>'],
		['/sitemap.xml', '<urlset/>'],
	]));
	const store = new Map([...old.objects, ...withdrawal.objects]);
	const ledger = new Map();
	const control = createReleaseControl({
		baseline: old.digest,
		store: {
			read: async slot => ledger.get(slot) ?? null,
			createIfAbsent: async (slot, value) => { if (!ledger.has(slot)) ledger.set(slot, value); },
		},
	});
	const read = createReleaseReader({ control, readObject: async hash => store.get(hash) });
	const respond = (path, init) => read(new Request('https://diary.invalid' + path, init));
	const artifact = (await respond('/entry/fictional/'));
	assert.equal(artifact.status, 200);
	assert.equal(artifact.headers.get('cache-control'), 'no-store');
	assert.equal(await artifact.text(), 'Synthetic public page');
	const approve = (id, generation, version) => control.execute({action:'approve',id,generation,version,bundle:withdrawal.digest});
	const release = (action,id,generation,version) => control.execute({action,id,generation,version,bundle:withdrawal.digest});
	const revoked = 'a'.repeat(64), accepted = 'b'.repeat(64);
	assert.equal((await approve('first-approval',0,revoked)).result, 'committed');
	assert.equal(await (await respond('/')).text(), 'Synthetic current index');
	assert.equal((await release('revoke','first-revocation',1,revoked)).result, 'committed');
	assert.equal((await release('activate','stale-job',1,revoked)).result, 'stale-view');
	assert.equal(await (await respond('/')).text(), 'Synthetic current index');
	assert.equal((await approve('second-approval',2,accepted)).result, 'committed');
	assert.equal((await release('activate','second-activation',3,accepted)).result, 'committed');
	assert.equal(await (await respond('/')).text(), 'Synthetic index after withdrawal');
	assert.equal((await respond('/entry/fictional/')).status, 404);
	assert.equal(await (await respond('/rss.xml')).text(), '<rss/>');
	assert.equal(await (await respond('/sitemap.xml')).text(), '<urlset/>');
});

test('missing or corrupt active bytes and storage faults fail closed without fallback', async () => {
	const release = await buildPublicBundle(new Map([['/', 'Expected bytes']]));
	const previous = await buildPublicBundle(new Map([['/', 'Do not fall back']]));
	let state = {active:{bundle:release.digest}};
	const store = new Map([...previous.objects, ...release.objects]);
	const read = createReleaseReader({
		control:{status:async()=>{ if (!state) throw Error('private journal error'); return state; }},
		readObject:async hash => store.get(hash),
	});
	const request = new Request('https://diary.invalid/');
	assert.equal(await (await read(request)).text(), 'Expected bytes');
	const bodyKey = [...release.objects.keys()].find(key => key !== release.digest);
	store.set(bodyKey, new TextEncoder().encode('untrusted body'));
	assert.equal((await read(request)).status, 503);
	store.set(release.digest, previous.objects.get(previous.digest));
	assert.equal((await read(request)).status, 503);
	store.delete(release.digest);
	assert.equal((await read(request)).status, 503);
	state = null;
	const failure = await read(request);
	assert.equal(failure.status, 503);
	assert.equal(failure.headers.get('cache-control'), 'no-store');
	assert.doesNotMatch(await failure.text(), /journal|fall back/);
});

test('only explicit public paths are accepted; routes never expose storage keys or methods', async () => {
	for (const path of ['/draft/','/api/admin','/release-proof.json','/entry/bad%2Fid/','/a/../']) {
		await assert.rejects(buildPublicBundle(new Map([['/', 'Index'],[path,'private']])));
	}
	const release = await buildPublicBundle(new Map([['/','Index'],['/_astro/main-A1.css','body {}']]));
	const read = createReleaseReader({control:{status:async()=>({active:{bundle:release.digest}})},readObject:async hash=>release.objects.get(hash)});
	for (const path of ['/draft/','/objects/'+release.digest,'/rss.xml/','/entry/bad%2fid/']) {
		assert.equal((await read(new Request('https://diary.invalid'+path))).status, 404);
	}
	assert.equal((await read(new Request('https://diary.invalid/',{method:'POST'}))).status, 405);
	const asset = await read(new Request('https://diary.invalid/_astro/main-A1.css',{method:'HEAD'}));
	assert.equal(asset.status, 200);
	assert.match(asset.headers.get('content-type'), /^text\/css/);
	assert.equal(await asset.text(), '');
});
