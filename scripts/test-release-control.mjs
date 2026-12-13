import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createReleaseControl} from '../publisher/release-control.mjs';
const hex=c=>c.repeat(64);
const baseline=hex('a'), version=hex('b'), bundle=hex('c');
const one='2026-12-13T14:00:00.000Z', two='2026-12-13T15:00:00.000Z';
const cmd=(action,generation,id,extra)=>({action,generation,id,version,bundle,...extra});
function setup(){
 const entries=new Map();
 let writes=0, time=one;
 const store={
  async read(n){return structuredClone(entries.get(n)??null);},
  async createIfAbsent(n,r){writes++; if(!entries.has(n))entries.set(n,structuredClone(r));}
 };
 return {store,make:()=>createReleaseControl({store,baseline,now:()=>time}),clock:v=>{time=v;},writes:()=>writes};
}
test('an unapproved or different bundle cannot go live',async()=>{
 const c=setup().make();
 assert.equal((await c.execute(cmd('activate',0,'early'))).result,'not-approved');
 assert.equal((await c.execute(cmd('approve',0,'yes'))).result,'committed');
 assert.equal((await c.execute(cmd('activate',1,'different',{bundle:hex('d')}))).result,'not-approved');
 assert.equal((await c.status()).active.bundle,baseline);
});
test('one acknowledged cancellation blocks both stale activation and reapproval',async()=>{
 const c=setup().make();
 await c.execute(cmd('approve',0,'yes'));
 const revoke=await c.execute(cmd('revoke',1,'no'));
 assert.equal(revoke.result,'committed');
 assert.equal((await c.execute(cmd('activate',1,'stale'))).result,'stale-view');
 assert.equal((await c.execute(cmd('activate',2,'again'))).result,'already-revoked');
 assert.equal((await c.execute(cmd('approve',2,'too-late'))).result,'version-already-used');
 assert.equal((await c.status()).active.bundle,baseline);
});
test('concurrent activation and cancellation can only commit one decision',async()=>{
 const s=setup(), c=s.make(); await c.execute(cmd('approve',0,'yes'));
 const p=await Promise.all([s.make().execute(cmd('activate',1,'go')),s.make().execute(cmd('revoke',1,'no'))]);
 assert.deepEqual(p.map(x=>x.result).sort(),['committed','stale-view']);
 const winner=p.find(x=>x.result==='committed').receipt.command.action;
 const status=await c.status();
 assert.equal(status.active.bundle,winner==='activate'?bundle:baseline);
 assert.equal(status.generation,2);
 if(winner==='activate')assert.equal((await c.execute(cmd('revoke',2,'too-late'))).result,'already-published');
});
test('a lost confirmation is recovered with its original timestamp and no extra write',async()=>{
 const s=setup(), c=s.make(); await c.execute(cmd('approve',0,'yes'));
 const save=s.store.createIfAbsent;
 s.store.createIfAbsent=async(...args)=>{await save(...args);throw Error('response lost');};
 const activate=cmd('activate',1,'go');
 const receipt=await c.execute(activate);
 assert.equal(receipt.result,'committed'); s.clock(two);
 assert.deepEqual(await s.make().execute(activate),receipt);
 assert.equal(receipt.state.active.publishedAt,one);
 assert.equal(s.writes(),2);
 assert.equal((await c.execute(cmd('revoke',1,'go'))).result,'request-id-conflict');
});
test('multiple versions retain history without replacing the previous release early',async()=>{
 const c=setup().make();
 await c.execute(cmd('approve',0,'yes')); await c.execute(cmd('activate',1,'go'));
 const second={version:hex('d'),bundle:hex('e')};
 await c.execute(cmd('approve',2,'second',second));
 assert.equal((await c.status()).active.bundle,bundle);
 assert.equal((await c.execute(cmd('revoke',3,'cancel',second))).state.active.bundle,bundle);
 assert.equal((await c.execute(cmd('activate',1,'go'))).state.generation,4);
});
test('a failed read and a write without confirmation do not expose a new release',async()=>{
 const s=setup(), c=s.make();
 s.store.createIfAbsent=async()=>{throw Error('offline');};
 assert.equal((await c.execute(cmd('approve',0,'yes'))).result,'unconfirmed');
 assert.equal((await c.status()).active.bundle,baseline);
 s.store.read=async()=>{throw Error('offline');};
 await assert.rejects(c.status(),/offline/);
});

