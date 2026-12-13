// Synthetic-only CLI: no Notion, Cloudflare, credentials, network or production write path.
import {mkdir, mkdtemp, readFile, writeFile, link, rm} from 'node:fs/promises';
import {basename, join, resolve} from 'node:path';
import {createReleaseControl} from '../publisher/release-control.mjs';

try {
 const [directory,action,generation,id,version,bundle,...extra]=process.argv.slice(2);
 if(!directory||!/^diary-control-test-[a-z0-9-]+$/i.test(basename(directory))||
    !['status','approve','revoke','activate'].includes(action)||extra.length||
    (action==='status'&&(generation||id||version||bundle)))throw Error('Usage: rehearsal directory and status, or approve|revoke|activate generation request-id version-sha bundle-sha');
 const root=resolve(directory);
 await mkdir(root,{mode:0o700,recursive:true});
 const store={
  async read(n){
   try{return JSON.parse(await readFile(join(root,n+'.json'),'utf8'));}
   catch(e){if(e.code==='ENOENT')return null;throw e;}
  },
  async createIfAbsent(n,r){
   const tmp=await mkdtemp(join(root,'.candidate-'));
   try{
    const file=join(tmp,'record');
    await writeFile(file,JSON.stringify(r),{mode:0o600,flag:'wx'});
    try{await link(file,join(root,n+'.json'));}catch(e){if(e.code!=='EEXIST')throw e;}
   }finally{await rm(tmp,{recursive:true,force:true});}
  }
 };
 const c=createReleaseControl({store,baseline:'a'.repeat(64)});
 const result=action==='status'?await c.status():await c.execute({action,generation:Number(generation),id,version,bundle});
 console.log(JSON.stringify(result));
 if(action!=='status'&&result.result!=='committed')process.exitCode=2;
} catch(e){console.error(e.message);process.exitCode=1;}

