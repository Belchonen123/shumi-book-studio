import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {zipSync} from 'fflate';
import {createResourceStore} from './studio-resources.mjs';
import {createRevisionStore,restoreBookRevision} from './revisions.mjs';
import {options,makeBook} from './core.mjs';
import {physicalPages} from '../public/page-model.js';

const app=fileURLToPath(new URL('../',import.meta.url)),work=path.resolve(app,'../../work');
const settings={storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',layout:'facing',mode:'ai'};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC','base64');
async function setup(){const data=await mkdtemp(path.join(work,'resources-fixture-')),assets=path.join(data,'assets');await mkdir(assets);return {data,assets,store:await createResourceStore({directory:path.join(data,'resources'),assets})};}
async function reference(book,assets){const name=book.id+'-characters-'+randomUUID()+'.png';await writeFile(path.join(assets,name),png);book.characterSheet={file:name,url:'/assets/'+name,width:1,height:1};return name;}

test('saved templates transfer typography and geometry while preserving target manuscript and captions',async()=>{
 const f=await setup(),source=makeBook(options(settings)),target=makeBook(options(settings));source.scenes[0].design.layers[0].font='Source Sans 3';source.scenes[0].design.layers[0].size=31;source.scenes[0].design.layers[0].text='Source words must not transfer';
 target.scenes[0].text='Target manuscript words';target.scenes[0].design.layers[0].text='Target edited story words';target.scenes[0].design.layers.push({...target.scenes[0].design.layers[0],id:'caption',text:'Target caption'});
 const saved=await f.store.create('template',source,'Watercolor house style'),applied=await f.store.apply(target,saved.id);
 assert.equal(applied.scenes[0].text,'Target manuscript words');assert.equal(applied.scenes[0].design.layers[0].text,'Target edited story words');assert.equal(applied.scenes[0].design.layers[0].font,'Source Sans 3');assert.equal(applied.scenes[0].design.layers[0].size,31);assert.equal(applied.scenes[0].design.layers[1].text,'Target caption');assert.equal(applied.revision,2);
 assert.ok(!(await readFile(path.join(f.data,'resources',saved.id+'.json'),'utf8')).includes('Source words must not transfer'));
 const incompatible=makeBook(options({...settings,layout:'overlay'}));await assert.rejects(f.store.apply(incompatible,saved.id),e=>e.status===409);
 source.scenes[0].design.layers[0].font='Unlicensed Font';await assert.rejects(f.store.create('template',source,'Bad design'),/text layer/);
});

test('cast resources preserve actual reference bytes and retain prior artwork with review flags',async()=>{
 const f=await setup(),source=makeBook(options(settings)),target=makeBook(options(settings));await reference(source,f.assets);const original=await reference(target,f.assets);source.characterGuide='Ruth wears a blue shawl; Naomi wears warm ochre.';
 target.scenes[0].image={file:target.id+'-'+randomUUID()+'.png',reference:original};target.checks={editorial:true,tradition:true,rights:true,metadata:true};
 const saved=await f.store.create('cast',source,'Ruth and Naomi'),applied=await f.store.apply(target,saved.id);
 assert.deepEqual(await f.store.reference(saved.id),png);assert.deepEqual(await readFile(path.join(f.assets,applied.characterSheet.file)),png);assert.equal(applied.characterGuide,source.characterGuide);assert.notEqual(applied.characterSheet.file,original);assert.equal(applied.characterHistory[0].file,original);
 assert.equal(applied.scenes[0].image.file,target.scenes[0].image.file);assert.equal(applied.scenes[0].image.reference,original);assert.equal(applied.scenes[0].image.needsReferenceReview,true);assert.ok(Object.values(applied.checks).every(v=>v===false));assert.equal((await f.store.list()).length,1);
 const bad=structuredClone(source);bad.characterSheet.file='../outside.png';await assert.rejects(f.store.create('cast',bad,'Bad path'),/character reference/);
});

test('revision snapshots are immutable and restore creates a new audited revision retaining newer assets',async()=>{
 const f=await setup(),store=await createRevisionStore({directory:path.join(f.data,'revisions')}),source=makeBook(options(settings));await reference(source,f.assets);source.scenes[0].image={file:'old-art.png',reference:source.characterSheet.file};
 assert.deepEqual((await store.list(source)).map(v=>[v.revision,v.current]),[[1,true]]);assert.deepEqual(await readdir(path.join(f.data,'revisions')),[]);
 await store.snapshot(source);const current=structuredClone(source);current.revision=2;current.title='Changed title';current.characterSheet={file:'new-reference.png'};current.scenes[0].image={file:'new-art.png'};current.checks={editorial:true};
 await store.snapshot({...source,title:'Must not overwrite'});assert.equal((await store.get(current,1)).title,source.title);
 const restored=restoreBookRevision(current,await store.get(current,1));assert.equal(restored.revision,3);assert.equal(restored.title,source.title);assert.equal(restored.scenes[0].image.file,'old-art.png');assert.ok(restored.scenes[0].imageHistory.some(a=>a.file==='new-art.png'));assert.ok(restored.characterHistory.some(a=>a.file==='new-reference.png'));assert.ok(Object.values(restored.checks).every(v=>!v));assert.equal(restored.history.at(-1).sourceRevision,1);
 assert.deepEqual((await store.list(current)).map(v=>v.revision),[2,1]);await assert.rejects(store.get(current,99),e=>e.status===404);await assert.rejects(store.get(current,'../1'),/revision/);
});

async function freePort(){const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));return port;}
async function until(fn){for(let i=0;i<250;i++){const result=await fn();if(result)return result;await new Promise(r=>setTimeout(r,10));}throw new Error('Fixture timed out.');}
test('local HTTP resources and restore enforce revisions and active-job locks without touching user books',{timeout:15000},async()=>{
 const f=await setup(),lib=path.join(f.data,'library'),env=path.join(f.data,'dummy.env');await mkdir(lib);await writeFile(env,'OPENAI_API_KEY=offline-test-only\n');const source=makeBook(options(settings)),target=makeBook(options(settings));await reference(source,f.assets);await reference(target,f.assets);target.scenes[0].text='Keep my manuscript';target.scenes[0].design.layers[0].text='Keep my manuscript';await Promise.all([source,target].map(b=>writeFile(path.join(lib,b.id+'.json'),JSON.stringify(b))));
 const port=await freePort(),origin='http://127.0.0.1:'+port,bootstrap=`globalThis.fetch=async()=>{console.log('FAKE_PROVIDER');await new Promise(r=>setTimeout(r,450));return new Response(JSON.stringify({data:[{b64_json:${JSON.stringify(png.toString('base64'))}}]}));};await import(${JSON.stringify(new URL('../server.mjs',import.meta.url).href)});`;
 let output='';const child=spawn(process.execPath,['--input-type=module','-e',bootstrap],{cwd:app,env:{...process.env,PORT:String(port),SHUMI_DATA_DIR:f.data,SHUMI_ENV_FILE:env,OPENAI_API_KEY:''},windowsHide:true,stdio:['ignore','pipe','pipe']});child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>output+=v);
 const api=async(route,method='GET',body)=>{const r=await fetch(origin+route,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};};
 try{
  await until(()=>{if(child.exitCode!==null)throw new Error(output);return output.includes('Shumi Book Studio');});
  const captured=await api('/api/resources/templates','POST',{bookId:source.id,revision:1,name:'House template'});assert.equal(captured.status,201);assert.equal((await api('/api/resources')).data.length,1);
  const portable=structuredClone(source);portable.scenes[0].image={...portable.characterSheet,reference:portable.characterSheet.file};
  const archive=zipSync({'book.json':Buffer.from(JSON.stringify(portable)),['assets/'+source.characterSheet.file]:png});
  const upload=async(route,bytes)=>{const response=await fetch(origin+route,{method:'POST',headers:{'Content-Type':'application/zip'},body:bytes});return {status:response.status,data:await response.json()};};
  const inspected=await upload('/api/import/inspect',archive);assert.equal(inspected.status,200,JSON.stringify(inspected.data));assert.equal(inspected.data.sourceBookId,source.id);assert.equal((await api('/api/books')).data.length,2,'inspection must not create a book');
  const imported=await upload('/api/import/project',archive);assert.equal(imported.status,201);assert.notEqual(imported.data.book.id,source.id);assert.equal(imported.data.book.revision,1);assert.notEqual(imported.data.book.characterSheet.file,source.characterSheet.file);assert.ok(Object.values(imported.data.book.checks).every(v=>!v));assert.equal((await api('/api/books/'+source.id)).data.revision,1);
  let converted=imported.data.book;const originalArt=converted.scenes[0].image,originalWords=converted.scenes.map(s=>s.text);
  const patchFor=(layout,extra={})=>({revision:converted.revision,title:converted.title,scenes:converted.scenes,author:converted.metadata.author,imprint:converted.metadata.imprint,layout,...extra});
  assert.equal((await api('/api/books/'+converted.id,'PATCH',patchFor('not-a-layout'))).status,400);assert.equal((await api('/api/books/'+converted.id,'PATCH',patchFor('overlay',{format:{pages:32}}))).status,400);
  for(const layout of ['overlay','single','facing']){const changed=await api('/api/books/'+converted.id,'PATCH',patchFor(layout));assert.equal(changed.status,200);converted=changed.data;assert.equal(converted.layout,layout);assert.equal(converted.format.pages,layout==='overlay'?24:32);assert.equal(physicalPages(converted).length,converted.format.pages);assert.deepEqual(converted.scenes[0].image,originalArt);assert.deepEqual(converted.scenes.map(s=>s.text),originalWords);}
  assert.equal((await upload('/api/import/project',Buffer.from('invalid zip'))).status,400);assert.equal((await api('/api/books')).data.length,3);
  assert.equal((await api('/api/resources/casts','POST',{bookId:source.id,revision:0,name:'Stale cast'})).status,409);
  const applied=await api('/api/books/'+target.id+'/apply-resource','POST',{revision:1,resourceId:captured.data.id});assert.equal(applied.status,200);assert.equal(applied.data.revision,2);assert.equal(applied.data.scenes[0].text,'Keep my manuscript');
  const proof={expectedRevision:2,category:'editorial',decision:'approved',reviewer:'Offline test editor',note:'Reviewed the exact saved text aloud.'};
  assert.equal((await api('/api/books/'+target.id+'/proofs','POST',{...proof,expectedRevision:1})).status,409);
  const recorded=await api('/api/books/'+target.id+'/proofs','POST',proof);assert.equal(recorded.status,201);assert.deepEqual(recorded.data.currentApproved,['editorial']);assert.equal((await api('/api/books/'+target.id)).data.revision,2,'proof does not mutate the book revision');
  assert.deepEqual((await api('/api/books/'+target.id+'/versions')).data.map(v=>v.revision),[2,1]);assert.equal((await api('/api/books/'+target.id+'/versions/1')).data.revision,1);
  assert.equal((await api('/api/books/'+target.id+'/restore-version','POST',{revision:1,sourceRevision:1})).status,409);
  const restored=await api('/api/books/'+target.id+'/restore-version','POST',{revision:2,sourceRevision:1});assert.equal(restored.status,200);assert.equal(restored.data.revision,3);
  const staleProof=(await api('/api/books/'+target.id+'/proofs')).data;assert.equal(staleProof.staleCount,1);assert.deepEqual(staleProof.currentApproved,[]);assert.equal(staleProof.records[0].reviewer,proof.reviewer);
  const job=await api('/api/jobs','POST',{bookId:target.id,requestLimit:1});assert.equal(job.status,202);await until(async()=>Boolean((await api('/api/jobs/'+job.data.id)).data.activeStep));
  assert.equal((await api('/api/books/'+target.id+'/restore-version','POST',{revision:3,sourceRevision:1})).status,409);assert.equal((await api('/api/books/'+target.id+'/apply-resource','POST',{revision:3,resourceId:captured.data.id})).status,409);assert.equal((await api('/api/resources/casts','POST',{bookId:target.id,revision:3,name:'Busy cast'})).status,409);
  assert.equal((await api('/api/books/'+target.id+'/proofs','POST',{...proof,expectedRevision:3})).status,409);
  await api('/api/jobs/'+job.data.id+'/pause','POST',{});await until(async()=>!(await api('/api/jobs/'+job.data.id)).data.active);assert.equal((output.match(/FAKE_PROVIDER/g)||[]).length,1);
 }finally{if(child.exitCode===null){const exited=new Promise(r=>child.once('exit',r));child.kill();await exited;}}
});
