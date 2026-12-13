import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AwsClient } from 'aws4fetch';
import { releaseDecision } from '../publisher/release-decision.mjs';

const env = process.env;
assert.match(env.CLOUDFLARE_ACCOUNT_ID ?? '', /^[a-f0-9]{32}$/);
assert.match(env.DIARY_R2_BUCKET ?? '', /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/);
assert.ok(env.DIARY_R2_ACCESS_KEY && env.DIARY_R2_SECRET_KEY);
const uri = 'https://' + env.CLOUDFLARE_ACCOUNT_ID + '.r2.cloudflarestorage.com/' +
  env.DIARY_R2_BUCKET + '/diary/shadow-authority/' + randomUUID() + '/';
const r2 = new AwsClient({accessKeyId:env.DIARY_R2_ACCESS_KEY,secretAccessKey:env.DIARY_R2_SECRET_KEY,service:'s3',region:'auto'});
const baseline='a'.repeat(64), candidate='b'.repeat(64), version='c'.repeat(64);
const first='2026-12-13T14:00:00.000Z';
const touched=new Set();
let step='initialize';
const request=(key,o={})=>{
  assert.ok(['revoked.json','race.json','lost.json'].includes(key));
  return r2.fetch(uri+key,{ ...o, redirect:'error',signal:AbortSignal.timeout(10000) });
};
function build(key) {
  let writes=0;
  let lose=false;
  const make = (now=()=>first) => releaseDecision({
    version, baseline, candidate, now,
    store:{
      read: async ()=>{
        const r=await request(key);
        if(r.status===404)return null;
        assert.ok(r.ok,'R2 authoritative read failed ('+r.status+')');
        return r.json();
      },
      createIfAbsent: async next=>{
        writes++;
        touched.add(key);
        const r=await request(key,{method:'PUT',headers:{'If-None-Match':'*','Content-Type':'application/json'},body:JSON.stringify(next),aws:{allHeaders:true}});
        if(lose && r.ok)throw Error('injected lost confirmation');
        if(r.ok||[409,412].includes(r.status))return;
        throw Error('R2 create-only failed ('+r.status+')');
      },
    },
  });
  return {make,simulateLostResponse(){lose=true;},get writes(){return writes;}};
}
try {
  step='acknowledged revocation';
  const a=build('revoked.json');
  assert.equal((await a.make().revoke('editor',version)).result,'committed');
  assert.equal((await a.make().activate('stale-build',version)).result,'lost');
  assert.equal(await a.make().activeRelease(),baseline);
  assert.equal(a.writes,1);
  console.log('PROVIDER_PASS: acknowledged revocation kept the release selector on the previous artifact');

  step='competing requests';
  const race=build('race.json');
  const pair=await Promise.all([race.make().activate('publish',version),race.make().revoke('cancel',version)]);
  assert.deepEqual(pair.map(x=>x.result).sort(),['committed','lost']);
  assert.deepEqual(pair[0].decision,pair[1].decision);
  assert.equal(await race.make().activeRelease(),pair[0].decision.release);
  console.log('PROVIDER_PASS: racing operations agreed on exactly one durable decision');

  step='unknown commit result';
  const r=build('lost.json');
  r.simulateLostResponse();
  const publish=await r.make().activate('exact-build',version);
  assert.equal(publish.result,'committed');
  const readback=await r.make(()=> '2026-12-13T15:00:00.000Z').activate('exact-build',version);
  assert.deepEqual(readback,publish);
  assert.equal(readback.decision.publishedAt,first);
  assert.equal(await r.make().activeRelease(),candidate);
  assert.equal(r.writes,1);
  console.log('PROVIDER_PASS: restart recovered the original receipt without a second write');
} catch(e) {
  console.error('Shared release rehearsal failed at '+step+': '+e.message);
  process.exitCode=1;
} finally {
  for(const key of touched){
    try{
      const r=await request(key,{method:'DELETE'});
      assert.ok(r.ok||r.status===404);
      assert.equal((await request(key)).status,404);
    }catch{process.exitCode=1; console.error('Isolated R2 cleanup not confirmed');}
  }
}

