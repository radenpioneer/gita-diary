import assert from 'node:assert/strict';
import { test } from 'node:test';
import { releaseDecision } from '../publisher/release-decision.mjs';

const baseline='a'.repeat(64), candidate='b'.repeat(64), version='c'.repeat(64);
const first='2026-12-13T14:00:00.000Z';
function scenario(options = {}) {
  let decision = null, writes = 0;
  const store = {
    read: async () => structuredClone(decision),
    createIfAbsent: async value => {
      writes++;
      if (decision === null) decision = structuredClone(value);
    },
  };
  return { store, get writes() { return writes; }, authority: releaseDecision({store, baseline, candidate, version, now:()=>first,...options}) };
}
test('a revocation already acknowledged always beats a stale activation',async()=>{
  const {authority} = scenario();
  assert.equal(await authority.activeRelease(), baseline);
  assert.equal((await authority.revoke('privacy-stop',version)).result,'committed');
  assert.equal((await authority.activate('stale-job',version)).result,'lost');
  assert.equal(await authority.activeRelease(), baseline);
});
test('when both readers saw no decision only one can win',async()=>{
  const {authority}=scenario();
  const result=await Promise.all([authority.activate('job',version),authority.revoke('stop',version)]);
  assert.deepEqual(result.map(x=>x.result).sort(),['committed','lost']);
  assert.deepEqual(result[0].decision,result[1].decision);
  assert.equal(await authority.activeRelease(),candidate);
});
test('recovers original receipt after a lost response and does not write again',async()=>{
  const s = scenario(); const save=s.store.createIfAbsent;
  s.store.createIfAbsent=async value=>{await save(value);throw Error('lost');};
  const a=await s.authority.activate('exact-job',version);
  const restarted=releaseDecision({store:s.store,version,baseline,candidate,now:()=> '2026-12-13T15:00:00.000Z'});
  assert.deepEqual(await restarted.activate('exact-job',version),a);
  assert.equal(a.decision.publishedAt,first);
  assert.equal(s.writes,1);
  assert.equal((await restarted.revoke('exact-job',version)).result,'lost');
});
test('a stale approval, read outage, invalid state or lost write never exposes candidate',async()=>{
  const s=scenario();
  assert.equal((await s.authority.activate('job','d'.repeat(64))).result,'version-mismatch');
  assert.equal(s.writes,0);
  s.store.createIfAbsent=async()=>{throw Error('unavailable');};
  assert.equal((await s.authority.activate('job',version)).result,'unconfirmed');
  assert.equal(await s.authority.activeRelease(),baseline);
  s.store.read=async()=>{throw Error('unavailable');};
  await assert.rejects(s.authority.activeRelease(),/unavailable/);
  s.store.read=async()=>({kind:'published',release:candidate});
  await assert.rejects(s.authority.activeRelease(),/Invalid committed/);
});

