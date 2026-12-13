import { AwsClient } from 'aws4fetch';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { DEFAULT_SITE_IDENTITY } from '../src/lib/site-identity.mjs';

const { env } = process;
const first = 'Uji versi publikasi · fixture sintetis';
const content = 'Paragraf sintetis untuk pemeriksaan penerbitan. Versi ini hanya digunakan di kotak uji privat.\n\nTidak ada nama, kenangan, atau catatan asli di dalamnya.';
const hash = value => createHash('sha256').update(value).digest('hex');
const expected = hash(JSON.stringify([first, content]));
let step = 'configuration', diagnosticStatus;
const touched = [];
let scratch, out, r2, pathOf;
try {
	if(env.GITHUB_ACTIONS!=='true'||env.GITHUB_REPOSITORY!=='radenpioneer/gita-diary'||env.GITHUB_REF!=='refs/heads/main'||env.GITHUB_EVENT_NAME!=='workflow_dispatch'||
		!/^\d{1,20}$/.test(env.GITHUB_RUN_ID??'')||!/^\d{1,6}$/.test(env.GITHUB_RUN_ATTEMPT??'')||
		!/^[a-f0-9]{32}$/i.test(env.CLOUDFLARE_ACCOUNT_ID??'')||!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(env.DIARY_R2_BUCKET??'')||
		!env.DIARY_R2_ACCESS_KEY||!env.DIARY_R2_SECRET_KEY||env.DIARY_SHADOW_FIXTURE_DIGEST!==expected||
		!/^sha256:[a-f0-9]{64}$/.test(env.DIARY_SHADOW_READY_VERSION??'')) throw Error('blocked');
	const keyPrefix = `diary/shadow-rehearsal/${env.GITHUB_RUN_ID}/${env.GITHUB_RUN_ATTEMPT}/`;
	const base = `https://${env.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.DIARY_R2_BUCKET}/`;
	pathOf = key => {
		if(!['entry.html','feed.xml','state.json','state-next.json'].includes(key))throw Error('shadow key forbidden');
		return base+keyPrefix+key;
	};
	r2 = new AwsClient({accessKeyId:env.DIARY_R2_ACCESS_KEY,secretAccessKey:env.DIARY_R2_SECRET_KEY,service:'s3',region:'auto'});
	const get = name => r2.fetch(pathOf(name), {redirect:'error',signal:AbortSignal.timeout(10_000)});
	async function put(name,body,conditions) {
		const r=await r2.fetch(pathOf(name),{method:'PUT',headers:conditions,body,redirect:'error',aws:{allHeaders:true},signal:AbortSignal.timeout(10_000)});
		if(r.ok && !touched.includes(name))touched.push(name);
		diagnosticStatus=r.status;
		return r;
	}
	step='private-static-build';
	scratch=await mkdtemp(join(tmpdir(),'diary-shadow-'));
	out='.local/builds/release-shadow-'+env.GITHUB_RUN_ID+'-'+env.GITHUB_RUN_ATTEMPT;
	await writeFile(join(scratch,'fixture.json'),JSON.stringify([{id:'shadow-synthetic',title:first,content,publishedAt:'2026-12-13T09:00:00Z'}]),{mode:0o600});
	const childEnv=Object.fromEntries(['PATH','HOME','TMPDIR','CI','LANG'].filter(k=>env[k]).map(k=>[k,env[k]]));
	await promisify(execFile)('npm',['run','build:public'],{env:{...childEnv,GITA_DIARY_APPROVED_SNAPSHOT:join(scratch,'fixture.json'),GITA_DIARY_APPROVED_SITE_IDENTITY_JSON:JSON.stringify(DEFAULT_SITE_IDENTITY),GITA_DIARY_BUILD_DIR:out}});
	const assets=[['entry.html',await readFile(join(out,'entry/shadow-synthetic/index.html'))],['feed.xml',await readFile(join(out,'rss.xml'))]];
	if(!assets[0][1].toString().includes(first)||!assets[1][1].toString().includes('/entry/shadow-synthetic/'))throw Error('artifact mismatch');
	step='immutable-artifact-readback';
	for (const [name,bytes] of assets) {
		const putResult=await put(name,bytes,{'If-None-Match':'*','Content-Type':'application/octet-stream'});
		if(!putResult.ok)throw Error('create-only asset failed');
		const observed=await get(name);
		if(!observed.ok||hash(Buffer.from(await observed.arrayBuffer()))!==hash(bytes))throw Error('actual artifact mismatch');
	}
	step='create-initial-shadow-state';
	const start={approvedVersion:env.DIARY_SHADOW_READY_VERSION,active:'previous',sequence:1};
	const revise={...start,approvedVersion:null,sequence:2};
	const headers={'If-None-Match':'*','Content-Type':'application/json'};
	if(!(await put('state.json',JSON.stringify(start),headers)).ok)throw Error('state create failed');
	step='r2-initial-state-readback';
	const old=await get('state.json');
	diagnosticStatus=old.status;
	const initial=old.ok ? await old.json() : null;
	if(initial?.active!=='previous'||initial.sequence!==1||initial.approvedVersion!==start.approvedVersion)throw Error('state read failed');
	// Competing operations claim the same next generation; neither can overwrite it.
	step='create-revocation-generation';
	if(!(await put('state-next.json',JSON.stringify(revise),headers)).ok)throw Error('revoke failed');
	step='reject-stale-generation';
	const stale=await put('state-next.json',JSON.stringify({...start,active:'unapproved',sequence:2}),headers);
	if(![409,412].includes(stale.status))throw Error('stale generation not safely rejected');
	step='final-shadow-state-readback';
	const [prior, next]=await Promise.all([get('state.json'),get('state-next.json')]);
	diagnosticStatus=next.status;
	const p=prior.ok?await prior.json():null, n=next.ok?await next.json():null;
	if(p?.active!=='previous'||p.sequence!==1||n?.active!=='previous'||n.approvedVersion!==null||n.sequence!==2)throw Error('previous release was not preserved');
	console.log('Private publishing rehearsal: exact-artifacts-stale-generation-blocked');
} catch {
	console.error('Private publishing rehearsal stopped at '+step+(Number.isInteger(diagnosticStatus)?' (HTTP '+diagnosticStatus+')':''));
	process.exitCode=1;
} finally {
	for(const name of touched.reverse()){
		try {
			const d=await r2.fetch(pathOf(name),{method:'DELETE',redirect:'error',signal:AbortSignal.timeout(10_000)});
			if(!d.ok && d.status!==404)process.exitCode=1;
		} catch { process.exitCode=1; }
	}
	if(scratch) await rm(scratch,{recursive:true,force:true});
	if(out) { await rm(out,{recursive:true,force:true}); await rm(out+'-cache',{recursive:true,force:true}); }
}
