import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AwsClient } from 'aws4fetch';
import { createReleaseControl } from '../publisher/release-control.mjs';
import { buildPublicBundle, createReleaseReader } from '../publisher/release-reader.mjs';
import { createReleaseHandoff } from '../publisher/release-handoff.mjs';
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
  assert.ok(['revoked.json','race.json','lost.json'].includes(key) || /^control-(multi|race|reader)-[1-6]\.json$/.test(key) || /^object-[a-f0-9]{64}$/.test(key));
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
  step='multi-generation editorial control';
  const journal=(name,failSlot,clock=()=>first,baselineBundle=baseline) => createReleaseControl({
    baseline:baselineBundle,now:clock,store:{
      async read(n){
        const r=await request('control-'+name+'-'+n+'.json');
        if(r.status===404)return null;
        assert.ok(r.ok,'R2 journal read failed ('+r.status+')');
        return r.json();
      },
      async createIfAbsent(n,value){
        const key='control-'+name+'-'+n+'.json';
        touched.add(key);
        const r=await request(key,{method:'PUT',headers:{'If-None-Match':'*','Content-Type':'application/json'},body:JSON.stringify(value),aws:{allHeaders:true}});
        if(n===failSlot&&r.ok)throw Error('simulated lost confirmation after durable write');
        if(r.ok||[409,412].includes(r.status))return;
        throw Error('R2 journal create failed ('+r.status+')');
      },
    },
  });
  const cmd=(action,generation,id,v=version,b=candidate)=>({action,generation,id,version:v,bundle:b});
  const ctl=journal('multi',4);
  assert.equal((await ctl.execute(cmd('approve',0,'first-approved'))).result,'committed');
  assert.equal((await ctl.execute(cmd('revoke',1,'first-revoked'))).result,'committed');
  assert.equal((await journal('multi').execute(cmd('activate',1,'old-job'))).result,'stale-view');
  assert.equal((await ctl.status()).active.bundle,baseline);
  const v2='d'.repeat(64), b2='e'.repeat(64);
  assert.equal((await ctl.execute(cmd('approve',2,'second-approved',v2,b2))).result,'committed');
  const activateSecond=cmd('activate',3,'second-published',v2,b2);
  const committed=await ctl.execute(activateSecond);
  assert.equal(committed.result,'committed');
  assert.equal(committed.state.generation,4);
  assert.equal(committed.state.active.bundle,b2);
  assert.equal(committed.state.active.publishedAt,first);
  assert.deepEqual(await journal('multi',null,()=> '2026-12-13T15:00:00.000Z').execute(activateSecond),committed);
  assert.equal((await request('control-multi-5.json')).status,404);
  const contender=journal('race');
  assert.equal((await contender.execute(cmd('approve',0,'ready'))).result,'committed');
  const competing=await Promise.all([journal('race').execute(cmd('activate',1,'go')),journal('race').execute(cmd('revoke',1,'no'))]);
  assert.deepEqual(competing.map(x=>x.result).sort(),['committed','stale-view']);
  assert.equal((await contender.status()).generation,2);
  console.log('PROVIDER_PASS: one editorial control validated exact bundles, concurrent cancellation, and restart recovery');

  step='verified reader over private storage';
  const before=await buildPublicBundle(new Map([
    ['/','Synthetic baseline'],['/entry/synthetic/','Synthetic entry'],
    ['/rss.xml','<rss>synthetic</rss>'],
  ]));
  const after=await buildPublicBundle(new Map([
    ['/','Synthetic replacement'],['/rss.xml','<rss/>'],
  ]));
  let artifactWrites=0;
  const writeObject=async(hash,bytes)=>{
    const key='object-'+hash;
    touched.add(key);
    artifactWrites++;
    const r=await request(key,{method:'PUT',headers:{'If-None-Match':'*'},body:bytes,aws:{allHeaders:true}});
    assert.ok(r.ok||[409,412].includes(r.status),'R2 immutable artifact write failed ('+r.status+')');
  };
  const readObject=async(hash,limit)=>{
    const r=await request('object-'+hash);
    if(r.status===404)return null;
    const length=r.headers.get('content-length');
    assert.ok(r.ok&&/^[0-9]+$/.test(length??'')&&Number(length)<=limit,'R2 artifact read failed');
    return new Uint8Array(await r.arrayBuffer());
  };
  for(const [hash,bytes] of before.objects)await writeObject(hash,bytes);
  const readerCtl=journal('reader',null,()=>first,before.digest);
  const serve=createReleaseReader({control:readerCtl,readObject});
  const handoff=createReleaseHandoff({control:readerCtl,readObject,createObject:writeObject});
  const get=route=>serve(new Request('https://private-rehearsal.invalid'+route));
  assert.equal(await (await get('/entry/synthetic/')).text(),'Synthetic entry');
  assert.equal((await readerCtl.execute(cmd('approve',0,'approve-replacement',version,after.digest))).result,'committed');
  assert.equal(await (await get('/')).text(),'Synthetic baseline');
  const activation=cmd('activate',1,'activate-replacement',version,after.digest);
  const incomplete=new Map([[after.digest,after.objects.get(after.digest)]]);
  assert.equal((await handoff.publish(activation,{digest:after.digest,objects:incomplete})).result,'bundle-unverified');
  assert.equal(await (await get('/')).text(),'Synthetic baseline');
  const delivered=await handoff.publish(activation,after);
  assert.equal(delivered.result,'committed');
  const writesAfterPublish=artifactWrites;
  const restarted=createReleaseHandoff({control:journal('reader',null,()=>first,before.digest),readObject,createObject:writeObject});
  assert.deepEqual(await restarted.publish(activation),delivered);
  assert.equal(artifactWrites,writesAfterPublish);
  assert.equal(delivered.receipt.time,first);
  console.log('PROVIDER_PASS: private handoff rejected incomplete artifacts and reconciled the original receipt without a rewrite');
  assert.equal(await (await get('/')).text(),'Synthetic replacement');
  assert.equal((await get('/entry/synthetic/')).status,404);
  assert.equal(await (await get('/rss.xml')).text(),'<rss/>');
  assert.equal((await get('/')).headers.get('cache-control'),'no-store');
  assert.ok((await request('object-'+after.digest,{method:'DELETE'})).ok);
  assert.equal((await get('/')).status,503);
  console.log('PROVIDER_PASS: verified reader served the active bundle only, removed withdrawn routes, and failed closed on missing R2 data');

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

