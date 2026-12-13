import assert from 'node:assert/strict';
import test from 'node:test';
import { createReleaseControl } from '../publisher/release-control.mjs';
import { buildPublicBundle, createReleaseReader } from '../publisher/release-reader.mjs';
import { createReleaseHandoff } from '../publisher/release-handoff.mjs';

async function scenario() {
	const baseline = await buildPublicBundle(new Map([['/','current']]));
	const candidate = await buildPublicBundle(new Map([['/','replacement'],['/rss.xml','<rss/>']]));
	const objects = new Map(baseline.objects), journal = new Map();
	const version = '1'.repeat(64);
	const control = createReleaseControl({
		baseline:baseline.digest,now:()=> '2026-12-13T09:00:00.000Z',
		store:{
			read:async n=>journal.get(n) ?? null,
			createIfAbsent:async(n,value)=>{if(!journal.has(n))journal.set(n,value);},
		},
	});
	const readObject = async key => objects.get(key);
	const write = async (key, bytes) => { if(!objects.has(key)) objects.set(key,bytes); };
	const serve = createReleaseReader({control, readObject});
	const readHome = async () => (await serve(new Request('https://diary.invalid/'))).text();
	const activate = {id:'publish',version,bundle:candidate.digest,generation:1};
	const approve = () => control.execute({...activate,action:'approve',id:'approve',generation:0});
	const revoke = () => control.execute({...activate,action:'revoke',id:'revoke'});
	return {candidate,objects,journal,control,readObject,write,readHome,activate,approve,revoke};
}

test('handoff requires exact approval and verifies every artifact before activation', async()=>{
	const s = await scenario();
	const handoff = createReleaseHandoff({control:s.control,readObject:s.readObject,createObject:s.write});
	const before = s.objects.size;
	assert.equal((await handoff.publish({...s.activate,generation:0},s.candidate)).result,'not-approved');
	assert.equal(s.objects.size,before);
	await s.approve();
	assert.equal((await handoff.publish({...s.activate,bundle:'a'.repeat(64)},s.candidate)).result,'not-approved');
	assert.equal(s.objects.size,before);
	const missing=new Map(s.candidate.objects);
	const bodyKey=[...missing.keys()].find(key=>key!==s.candidate.digest);
	missing.delete(bodyKey);
	assert.equal((await handoff.publish(s.activate,{...s.candidate,objects:missing})).result,'bundle-unverified');
	assert.equal(await s.readHome(),'current');
	assert.equal(s.journal.size,1);
	const extra='e'.repeat(64);
	s.candidate.objects.set(extra,new TextEncoder().encode('not in manifest'));
	const result=await handoff.publish(s.activate,s.candidate);
	assert.equal(s.objects.has(extra),false);
	assert.equal(result.result,'committed');
	assert.equal(result.receipt.time,'2026-12-13T09:00:00.000Z');
	assert.equal(await s.readHome(),'replacement');
});

test('revocation while staging wins without replacing the active release', async()=>{
	const s = await scenario();
	await s.approve();
	let revoked=false;
	const handoff=createReleaseHandoff({control:s.control,readObject:s.readObject,async createObject(key,bytes){
		await s.write(key,bytes);
		if(!revoked) {revoked=true;assert.equal((await s.revoke()).result,'committed');}
	}});
	assert.equal((await handoff.publish(s.activate,s.candidate)).result,'stale-view');
	assert.equal(await s.readHome(),'current');
});

test('a retry recovers the committed receipt without source content or another write',async()=>{
	const s = await scenario();
	await s.approve();
	const h=createReleaseHandoff({control:s.control,readObject:s.readObject,createObject:s.write});
	const first=await h.publish(s.activate,s.candidate);
	assert.equal(first.result,'committed');
	const retry=createReleaseHandoff({control:s.control,readObject:async()=>assert.fail('must not read bundle'),createObject:async()=>assert.fail('must not stage again')});
	assert.deepEqual(await retry.publish(s.activate),first);
	assert.equal((await retry.publish({...s.activate,bundle:'e'.repeat(64)})).result,'request-id-conflict');
	assert.equal(s.journal.size,2);
});
