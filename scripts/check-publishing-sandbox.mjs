import { pathToFileURL } from 'node:url';
import { inspectNotionReady, notionReadyVersion } from '../src/lib/notion-publishing.mjs';

const API = 'https://api.notion.com/v1';
const VERSION = '2026-03-11';
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const NAME = 'Sandbox Publikasi (Privat)';
const BODY = 'Isi sintetis untuk memeriksa versi yang disetujui. Tidak untuk diterbitkan.';
const rich = content => [{type:'text',text:{content}}];
const plain = items => items?.map(i=>i.plain_text ?? i.text?.content ?? '').join('');

export function requireSandboxConfig({ source, token, exclusions, run }) {
	if (!UUID.test(source ?? '') || !token || /\s/.test(token) || !/^\d{1,20}$/.test(run ?? '') ||
		!Array.isArray(exclusions) || exclusions.length < 4 ||
		exclusions.some(x=>!['pages','data_sources'].includes(x?.resource)||!UUID.test(x.id ?? '')||x.id.toLowerCase()===source.toLowerCase()) ||
		new Set(exclusions.map(x=>x.id.toLowerCase())).size!==exclusions.length ||
		!exclusions.some(x=>x.resource==='pages') || !exclusions.some(x=>x.resource==='data_sources')) {
		throw new Error('missing-or-invalid-sandbox-config');
	}
}

export async function checkPublishingSandbox({source,token,exclusions,run,request=fetch}) {
	requireSandboxConfig({source,token,exclusions,run});
	let step='integration-identity';
	const headers={Authorization:'Bearer '+token,'Notion-Version':VERSION,'Content-Type':'application/json'};
	const isOwn = p=>p && p.object==='page' && UUID.test(p.id) && !p.in_trash && !p.archived &&
		p.parent?.type==='data_source_id' && p.parent.data_source_id?.toLowerCase()===source.toLowerCase();
	const response = (route,options={})=>request(API+route,{...options,headers,redirect:'error',signal:AbortSignal.timeout(10_000)});
	const json = async (path, method='GET', body)=>{
		const r=await response(path,{method,...(body?{body:JSON.stringify(body)}:{})});
		if(!r.ok) throw Error('rejected');
		return r.json();
	};
	const select = name=>({select:{name}});
	const clear = { Status:select('Draft'), 'Ready Version':{rich_text:[]} };
	let page;
	let mayBeReady=false;
	try {
		const bot=await json('/users/me');
		if(bot.type!=='bot'||!UUID.test(bot.id))throw Error('wrong identity');
		step='cross-scope-denial';
		for(const {resource,id} of exclusions){
			const r=await response('/'+resource+'/'+id);
			await r.body?.cancel();
			if(r.status!==404 && r.status!==403)throw Error('scope too wide');
		}
		step='sandbox-schema';
		const ds=await json('/data_sources/'+source);
		if(ds.object!=='data_source'||ds.id?.toLowerCase()!==source.toLowerCase()||plain(ds.title)!==NAME||
			ds.properties?.Title?.type!=='title'||ds.properties?.Status?.type!=='select'||
			ds.properties?.['Ready Version']?.type!=='rich_text'||ds.properties?.['Revision Of']?.type!=='relation')throw Error('wrong source');
		step='unique-fixture';
		const title='Uji integrasi privat '+run;
		const q=await json('/data_sources/'+source+'/query','POST',{filter:{property:'Title',title:{equals:title}},page_size:2});
		if(q.has_more!==false||!Array.isArray(q.results)||q.results.length>1||!q.results.every(isOwn))throw Error('ambiguous');
		page=q.results[0];
		if(!page){
			page=await json('/pages','POST',{
				parent:{type:'data_source_id',data_source_id:source},
				properties:{Title:{title:rich(title)},...clear},
				children:[{object:'block',type:'paragraph',paragraph:{rich_text:rich(BODY)}}],
			});
		}
		if(!isOwn(page)||plain(page.properties?.Title?.title)!==title||page.properties?.Status?.select?.name!=='Draft')throw Error('outside draft');
		step='native-body-readback';
		const blocks=await json('/blocks/'+page.id+'/children?page_size=2');
		const only=blocks.results?.[0];
		if(blocks.has_more!==false||blocks.results.length!==1||only?.type!=='paragraph'||only.has_children||plain(only.paragraph?.rich_text)!==BODY)throw Error('wrong body');
		step='explicit-ready-version';
		const digest=notionReadyVersion({pageId:page.id,title,content:BODY,revisionOf:null});
		mayBeReady=true;
		const ready=await json('/pages/'+page.id,'PATCH',{properties:{Status:select('Ready'),'Ready Version':{rich_text:rich(digest)}}});
		if(!isOwn(ready)||ready.properties.Status.select.name!=='Ready'||plain(ready.properties['Ready Version'].rich_text)!==digest)throw Error('write response mismatch');
		step='version-bound-readback';
		const results=await inspectNotionReady({dataSourceId:source,token,fetchImpl:request});
		if(!results.some(x=>x.pageId===page.id&&x.state==='authorized'))throw Error('no bound version');
		step='return-to-draft';
		const draft=await json('/pages/'+page.id,'PATCH',{properties:clear});
		if(!isOwn(draft)||draft.properties.Status.select.name!=='Draft'||plain(draft.properties['Ready Version'].rich_text)!=='')throw Error('clear not verified');
		mayBeReady=false;
		return 'sandbox-access-and-version-verified';
	} catch {
		if(mayBeReady&&isOwn(page)) { try { await json('/pages/'+page.id,'PATCH',{properties:clear}); } catch { /* leave failure observable; do not claim cleanup */ } }
		throw new Error(step);
	}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
	const {env}=process;
	try {
		const exclusions=JSON.parse(env.NOTION_SANDBOX_EXCLUSIONS??'[]');
		const result=await checkPublishingSandbox({source:env.NOTION_PUBLISHING_SANDBOX_SOURCE,token:env.NOTION_PUBLISHING_SANDBOX_TOKEN,exclusions,run:env.GITHUB_RUN_ID});
		console.log('Publishing sandbox: '+result);
	} catch(e) {
		const code=new Set(['missing-or-invalid-sandbox-config','integration-identity','cross-scope-denial','sandbox-schema','unique-fixture','native-body-readback','explicit-ready-version','version-bound-readback','return-to-draft']);
		console.error('Publishing sandbox stopped: '+(code.has(e?.message)?e.message:'invalid-settings'));
		process.exitCode=1;
	}
}
