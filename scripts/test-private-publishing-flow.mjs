import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { Readable } from 'node:stream';
import { readFile, rm, writeFile, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { createPrivatePublishingFlow } from '../publisher/private-publishing-flow.mjs';
import { DEFAULT_SITE_IDENTITY } from '../src/lib/site-identity.mjs';

const run = promisify(execFile);
const token = 'test-token-with-no-provider-access';
const site = 'https://gita.radenpioneer.net';
const time = '2026-12-13T17:00:05.000Z';
const settings = { ...DEFAULT_SITE_IDENTITY, title: 'Rehearsal only', about: 'Hi, this is a synthetic profile.' };
const baseline = { id:'synthetic-old', title:'Previous synthetic page', content:'Previously published synthetic text.', publishedAt:'2026-12-13T01:00:00Z' };
const candidate = { id:'synthetic-new', title:'New synthetic page', content:'Authorized synthetic content for the private fixture.', metadata:{publishedAt:'2026-12-13T17:00:05Z'}, settings };
candidate.url = site + '/entry/' + candidate.id + '/';
const rowId = '12345678-1234-4321-a234-123456781234';
const eventId = '12345678-1234-4321-a234-123456781999';

function webhook(secret=token) {
	const body=JSON.stringify({id:eventId,type:'page.properties_updated',entity:{type:'page',id:rowId},text:'untrusted webhook text must never appear'});
	const signature='sha256='+ createHmac('sha256',secret).update(body).digest('hex');
	return new Request('http://localhost/webhook',{method:'POST',headers:{'x-notion-signature':signature},body});
}

async function privateFixture(t) {
	const workspace = await mkdtemp(join(tmpdir(),'diary-rehearsal-'));
	const outputs = [];
	const source = { id:candidate.id, pageId:rowId, version:'v1', authorizedVersion:'v1', status:'Ready', submission:structuredClone(candidate) };
	const flags={complete:true,failPromotion:false,failConfirmation:false};
	const counters={reads:0,builds:0,promotions:0};
	let live, fence=0, lease, flow;
	const pending=[], seen=new Set(), attempts=new Map(), alerts=[];
	async function build(entries, meta) {
		const id='release-rehearsal-'+randomUUID(), out='.local/builds/'+id, input=join(workspace,id+'.json');
		outputs.push(out);
		await writeFile(input,JSON.stringify(entries),{mode:0o600});
		await run('npm',['run','build:public'],{env:{...process.env,GITA_DIARY_APPROVED_SNAPSHOT:input,GITA_DIARY_APPROVED_SITE_IDENTITY_JSON:JSON.stringify(settings),GITA_DIARY_BUILD_DIR:out}});
		await writeFile(join(out,'release-proof.json'),JSON.stringify(meta));
		return resolve(out);
	}
	const initial = {version:'previous',entryUrls:[site+'/entry/'+baseline.id+'/']};
	live = {...initial, artifact:await build([baseline], initial)};
	const server = createServer(async (req,res) => {
		try {
			const p=new URL(req.url,'http://127.0.0.1').pathname;
			if (p==='/webhook') {
				const request = new Request('http://127.0.0.1/webhook', {
					method:req.method, headers:req.headers,
					...(req.method==='POST' ? { body:Readable.toWeb(req), duplex:'half' } : {}),
				});
				const result=await flow.receive(request);
				res.writeHead(result.status==='rejected'?400:200,{'Content-Type':'application/json'}).end(JSON.stringify(result));
				return;
			}
			const safe=new Set(['/', '/entry/synthetic-new/', '/entry/synthetic-old/', '/release-proof.json', '/rss.xml']);
			if(!safe.has(p)) {res.writeHead(404).end();return;}
			const file = p.endsWith('/') ? p.slice(1)+'index.html' : p.slice(1);
			const bytes=await readFile(join(live.artifact,file));
			res.writeHead(200).end(bytes);
		} catch {res.writeHead(404).end();}
	}).listen(0,'127.0.0.1');
	await once(server,'listening');
	t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));for(const p of outputs){await rm(p,{recursive:true,force:true});await rm(p+'-cache',{recursive:true,force:true});}await rm(workspace,{recursive:true,force:true});});
	const url=path=>`http://127.0.0.1:${server.address().port}${path}`;
	const get=async pageId=>{counters.reads++;return pageId===rowId?structuredClone(source):null};
	const release={
		publicOrigin:site, getCurrentSubmission:get,
		acquireReleaseLock:async()=> lease ? null : (lease={token:randomUUID(),fence:++fence}),
		releaseReleaseLock:async input=>{if(lease?.token===input.leaseToken)lease=null;},
		markPublishing:async(input)=>{
			if(source.version!==input.expectedVersion || input.leaseToken!==lease?.token)return false;
			source.status='Publishing';return true;
		},
		getDeployedVersion:async()=>live,
		buildRelease:async({authorizedSubmission:s,contentHash})=>{
			counters.builds++;
			const releaseId=randomUUID();
			const entryUrls=[...initial.entryUrls,s.url];
			const artifact=await build([baseline,{id:s.id,title:s.title,content:s.content,publishedAt:s.metadata.publishedAt}],{version:releaseId,contentHash,entryUrls,publishedAt:time});
			return {releaseId,artifact,entryUrl:s.url,contentHash};
		},
		deployRelease:async({artifact,releaseId,contentHash,leaseToken,leaseFence,expectedVersion,authorizedVersion})=>{
			if(flags.failPromotion || leaseToken!==lease?.token || leaseFence!==lease?.fence || source.status!=='Publishing'||source.version!==expectedVersion||source.authorizedVersion!==authorizedVersion)throw Error('synthetic provider unavailable');
			counters.promotions++;
			live={artifact,version:releaseId,entryUrl:candidate.url,contentHash,deploymentUrl:url('/')};
			return {version:releaseId,deploymentId:releaseId,url:url('/')};
		},
		verifyDeployment:async({entryUrl})=>{
			const p=new URL(entryUrl).pathname;
			const [proof, page] = await Promise.all([fetch(url('/release-proof.json')),fetch(url(p))]);
			if(!proof.ok||!page.ok)return {ready:false};
			const evidence=await proof.json();
			return {...evidence,ready:(await page.text()).includes(candidate.content)};
		},
		markPublished:async(p)=>{
			if(flags.failConfirmation||p.leaseToken!==lease?.token||p.expectedVersion!==source.version)return false;
			source.status='Published';source.publishedAt=p.publishedAt;source.publicUrl=p.url;return true;
		},
		writePrivateFeedback:async()=>false,
	};
	const recovery={
		listArchive:async()=>({complete:flags.complete,entries:[structuredClone(source)]}),
		getCurrentSubmission:get, acquireLock:async()=>({token:'separate-recovery-lease',fence:1}),releaseLock:async()=>{},
		recordFailure:async({key})=>{const attempt=(attempts.get(key)??0)+1;attempts.set(key,attempt);return {attempt};},
		scheduleRetry:async p=>pending.push(p), sendPrivateAlert:async a=>alerts.push(a),
		claimEvent:async({eventId})=>{if(seen.has(eventId))return false;seen.add(eventId);return true;},
		claimAlert:async()=>true, now:()=>time,
	};
	flow=createPrivatePublishingFlow({verificationToken:token,release,recovery});
	const sendWebhook=async (fixture)=> {
		const response=await fetch(url('/webhook'),{method:'POST',headers:fixture.headers,body:await fixture.text()});
		return response.json();
	};
	return { source,flags,counters,pending,alerts,url,flow,sendWebhook };
}

test('private signed delivery rejects fake events, publishes a real static artifact, and ignores duplicates',async t=>{
	const x=await privateFixture(t);
	assert.equal((await x.sendWebhook(webhook('bad'))).status,'rejected');
	assert.equal(x.counters.reads,0);
	assert.equal((await x.sendWebhook(webhook())).status,'published');
	assert.equal(x.source.publicUrl,candidate.url);
	assert.equal(x.source.publishedAt,time);
	assert.equal((await x.sendWebhook(webhook())).reason,'duplicate-event');
	assert.equal(x.counters.promotions,1);
	const rss=await (await fetch(x.url('/rss.xml'))).text();
	assert.match(rss,/Previous synthetic page/);assert.match(rss,/New synthetic page/);
	assert.doesNotMatch(rss,/untrusted webhook text/);
});

test('private reconciliation recovers missed webhook, failed promotion and lost confirmation without redeploying twice', async t=>{
	const x=await privateFixture(t);
	x.flags.complete=false;
	assert.equal((await x.flow.reconcile()).reason,'archive-incomplete');
	assert.equal(x.counters.builds,0);
	x.flags.complete=true;
	x.flags.failPromotion=true;
	assert.equal((await x.flow.reconcile()).retryScheduled,1);
	assert.equal((await fetch(x.url('/entry/synthetic-old/'))).status,200);
	assert.equal((await fetch(x.url('/entry/synthetic-new/'))).status,404);
	x.flags.failPromotion=false;x.flags.failConfirmation=true;
	assert.equal((await x.flow.reconcile()).retryScheduled,1);
	assert.equal(x.source.status,'Publishing');assert.equal(x.counters.promotions,1);
	assert.equal((await fetch(x.url('/entry/synthetic-new/'))).status,200);
	x.flags.failConfirmation=false;
	assert.equal((await x.flow.reconcile()).processed,1);
	assert.equal(x.counters.promotions,1);assert.equal(x.counters.builds,2);
	assert.equal(x.source.publishedAt,time);
	assert.equal(x.pending[2].runAt,'2026-12-13T17:05:05.000Z');
});
