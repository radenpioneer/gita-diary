import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPublishingSandbox, requireSandboxConfig } from './check-publishing-sandbox.mjs';
const id=n=>'aaaaaaaa-bbbb-cccc-dddd-'+String(n).padStart(12,'0');
const source=id(1), page=id(2);
const exclusions=[{resource:'pages',id:id(4)},{resource:'pages',id:id(5)},{resource:'data_sources',id:id(6)},{resource:'data_sources',id:id(7)}];
const config={source,token:'synthetic-test-only',exclusions,run:'1234'};
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status});
test('require scoped positive and negative fixtures before accepting any input',()=>{
	assert.doesNotThrow(()=>requireSandboxConfig(config));
	for(const invalid of [{token:''},{run:'input/path'},{exclusions:[]},{exclusions:[...exclusions,{resource:'pages',id:source}]}]){
		assert.throws(()=>requireSandboxConfig({...config,...invalid}), /invalid-sandbox-config/);
	}
});
test('a credential with unexpected visibility is refused before reaching the sandbox or writing',async()=>{
	let calls=0;
	await assert.rejects(checkPublishingSandbox({...config,request:async(url,opt)=>{
		calls++; assert.equal(opt.method,'GET');
		if(url.endsWith('/users/me'))return reply({type:'bot',id:id(3)});
		assert.equal(url,'https://api.notion.com/v1/pages/'+id(4));
		return reply({ignored:'fixture'});
	}}), /cross-scope-denial/);
	assert.equal(calls,2);
});
test('durable sandbox version is read back and fixture returns to Draft without touching any other page',async()=>{
	const tag=(type,value)=>({type,[type]:value});
	const own = {object:'page',id:page,parent:{type:'data_source_id',data_source_id:source}};
	let draft, block;
	let writes=0;
	const req=async (url, opt)=>{
		assert.match(url,/^https:\/\/api\.notion\.com\/v1\//);
		const u=new URL(url),path=u.pathname;
		if(path.endsWith('/users/me'))return reply({type:'bot',id:id(3)});
		if(exclusions.some(x=>path.endsWith('/'+x.id)))return reply({},404);
		if(path.endsWith('/'+source))return reply({object:'data_source',id:source,title:[{plain_text:'Sandbox Publikasi (Privat)'}],
			properties:{Title:tag('title',[]),Status:tag('select',null),'Ready Version':tag('rich_text',[]),'Revision Of':tag('relation',[])}});
		if(path.endsWith('/'+source+'/query')){
			const q=JSON.parse(opt.body);
			return reply({has_more:false,results:q.filter.property==='Title'?[]:[draft]});
		}
		if(path.endsWith('/pages')){
			assert.equal(opt.method,'POST');
			const payload=JSON.parse(opt.body);
			assert.equal(payload.parent.data_source_id,source);
			block=payload.children[0];
			block.paragraph.rich_text=block.paragraph.rich_text.map(x=>({...x,plain_text:x.text.content}));
			draft={...own,properties:{...payload.properties,Title:tag('title',payload.properties.Title.title.map(x=>({...x,plain_text:x.text.content}))), 'Revision Of':tag('relation',[])}};
			return reply(draft);
		}
		if(path.endsWith('/blocks/'+page+'/children'))return reply({results:[block],has_more:false});
		assert.equal(path,'/v1/pages/'+page);
		assert.equal(opt.method,'PATCH');
		writes++;
		const q=JSON.parse(opt.body);
		draft.properties.Status=q.properties.Status;
		draft.properties['Ready Version']={rich_text:q.properties['Ready Version'].rich_text.map(x=>({...x,plain_text:x.text.content}))};
		return reply(draft);
	};
	assert.equal(await checkPublishingSandbox({...config,request:req}),'sandbox-access-and-version-verified');
	assert.equal(writes,2);
	assert.equal(draft.properties.Status.select.name,'Draft');
	assert.deepEqual(draft.properties['Ready Version'].rich_text,[]);
});
