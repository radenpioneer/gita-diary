import assert from 'node:assert/strict';
import test from 'node:test';
import worker from '../publisher/private-r2-reader-worker.mjs';
import { buildPublicBundle } from '../publisher/release-reader.mjs';

const prefix = 'diary/private-reader/test/';
const req = (path = '/', method = 'GET') => new Request('https://private-reader.invalid' + path, { method });
const enc = new TextEncoder();
async function fixture() {
	const first = await buildPublicBundle(new Map([['/', 'before'], ['/entry/old/', 'first']]));
	const next = await buildPublicBundle(new Map([['/', 'after'], ['/rss.xml', '<rss/>']]));
	const version = 'f'.repeat(64);
	const map = new Map([...first.objects, ...next.objects].map(([key, bytes]) => [prefix + 'objects/' + key, bytes]));
	const read = [];
	const env = { DIARY_RELEASE_PREFIX:prefix, DIARY_BASELINE:first.digest, DIARY_RELEASES:{
		async get(key) {
			read.push(key);
			const b = map.get(key);
			return b ? { size:b.byteLength, arrayBuffer:async () => b.slice().buffer } : null;
		},
	} };
	function record(slot, action) {
		map.set(prefix + 'journal/' + slot + '.json', enc.encode(JSON.stringify({ slot,
			time:'2026-12-17T18:00:00.000Z', command:{ action,id:action,generation:slot-1,version,bundle:next.digest },
		})));
	}
	return { env, map, record, read, first, next };
}

test('only committed bundles appear; withdrawal invalidates the old route without a cache fallback', async () => {
	const {env,record,read} = await fixture();
	const fetch = path => worker.fetch(req(path),env);
	assert.equal(await (await fetch('/')).text(), 'before');
	record(1,'approve');
	assert.equal(await (await fetch('/entry/old/')).text(),'first');
	record(2,'activate');
	assert.equal(await (await fetch('/')).text(),'after');
	assert.equal((await fetch('/entry/old/')).status,404);
	assert.equal((await fetch('/rss.xml')).headers.get('Cache-Control'),'no-store');
	assert.ok(read.every(key => key.startsWith(prefix)));
});

test('a revoked proposal stays invisible and missing committed bytes do not fall back', async () => {
	const {env,record,map,first} = await fixture();
	record(1,'approve');
	record(2,'revoke');
	assert.equal(await (await worker.fetch(req(),env)).text(),'before');
	map.delete(prefix + 'objects/' + first.digest);
	assert.equal((await worker.fetch(req(),env)).status,503);
});

test('rejects malformed config and non-read operations; fails closed on journal and provider errors', async () => {
	const {env,map} = await fixture();
	assert.equal((await worker.fetch(req(),{...env,DIARY_RELEASE_PREFIX: 'diary/'})).status,503);
	assert.equal((await worker.fetch(req('/', 'POST'),env)).status,405);
	assert.equal(await (await worker.fetch(req('/', 'HEAD'),env)).text(),'');
	map.set(prefix + 'journal/1.json',enc.encode('{"broken":true}'));
	assert.equal((await worker.fetch(req(),env)).status,503);
	assert.equal((await worker.fetch(req(),{...env,DIARY_RELEASES:{get(){throw Error('provider down')}}})).status,503);
});
