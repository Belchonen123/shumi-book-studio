import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createProductionBatchStore} from './production-batches.mjs';
import {createJobEngine} from './jobs.mjs';
import {makeBook,options} from './core.mjs';
import {batchAuthorization,newBatchStory,mountBatchProduction} from '../public/batch-production-ui.js';

const work=fileURLToPath(new URL('../../../work/',import.meta.url));
const settings={storyId:'tanakh-ruth',title:'Batch Ruth',age:'3-5',style:'Soft watercolor',layout:'overlay'};
const item=(extra={})=>({options:{...settings},requestLimit:2,quality:'draft',workflow:'automatic',writingMode:'standard',scope:'foundation',priority:0,...extra});
const plan=items=>({name:'Fixture batch',items,authorizedRequests:items.reduce((sum,item)=>sum+item.requestLimit,0)});
const defer=()=>{let resolve;const promise=new Promise(done=>resolve=done);return {promise,resolve};};
async function memoryFixture({dispatch,storedJobs=new Map(),directory}={}){
 directory??=await mkdtemp(path.join(work,'batch-memory-'));const calls=[],resumes=[],pauses=[];
 const jobs={async list(){return structuredClone([...storedJobs.values()]);},activeCount(){return [...storedJobs.values()].filter(job=>job.active).length;},async create(input){calls.push(structuredClone(input));const prior=[...storedJobs.values()].find(job=>job.clientRequestId===input.clientRequestId);if(prior)return structuredClone(prior);const job={id:randomUUID(),bookId:input.bookId||randomUUID(),clientRequestId:input.clientRequestId,title:input.options?.title||'Existing book',status:'running',stage:'characters',active:true,requestsUsed:1,requestLimit:input.requestLimit,totalImages:12,completedImages:0,checkpoint:null,requiresRetryConfirmation:false};storedJobs.set(job.id,job);if(dispatch)await dispatch(job,input);return structuredClone(job);},async pause(id){pauses.push(id);const job=storedJobs.get(id);Object.assign(job,{status:'paused',active:false});return structuredClone(job);},async resume(id){resumes.push(id);const job=storedJobs.get(id);Object.assign(job,{status:'running',active:true});return structuredClone(job);}};
 const book=makeBook(options({...settings,mode:'ai'})),store=await createProductionBatchStore({directory,jobs,loadBook:async id=>id===book.id?book:null,pollMs:0});return {store,jobs,book,storedJobs,directory,calls,resumes,pauses};
}

test('saving validates explicit aggregate caps and creates no jobs; priority and order choose one dispatch',async()=>{
 const f=await memoryFixture();try{
  await assert.rejects(f.store.create({...plan([item()]),authorizedRequests:3}),/exact total/);
  await assert.rejects(f.store.create(plan(Array.from({length:21},()=>item()))),/1 and 20/);
  await assert.rejects(f.store.create(plan([item({quality:undefined})])),/quality/);
  const batch=await f.store.create(plan([item({options:{...settings,title:'Later'}}),item({priority:10,options:{...settings,title:'First'}})]));await f.store.tick();assert.equal(f.calls.length,0);assert.equal(batch.authorizedRequests,4);
  await f.store.run(batch.id,{revision:batch.revision});assert.equal(f.calls.length,1);assert.equal(f.calls[0].options.title,'First');await f.store.tick();assert.equal(f.calls.length,1);
  const first=[...f.storedJobs.values()][0];Object.assign(first,{status:'complete',active:false,requestsUsed:2});await f.store.tick();assert.equal(f.calls.length,2);assert.equal(f.calls[1].options.title,'Later');
  await assert.rejects(f.store.run(batch.id,{revision:batch.revision}),/changed/);
 }finally{await f.store.shutdown();}
});

test('manual active work blocks dispatch and batch pause never pauses the unrelated manual job',async()=>{
 const f=await memoryFixture();try{
  const manual={id:randomUUID(),clientRequestId:randomUUID(),active:true,status:'running',requestsUsed:1,requestLimit:5};f.storedJobs.set(manual.id,manual);
  let batch=await f.store.create(plan([item()]));batch=await f.store.run(batch.id,{revision:batch.revision});assert.equal(f.calls.length,0);
  batch=await f.store.pause(batch.id,{revision:batch.revision});assert.equal(f.pauses.length,0);manual.active=false;manual.status='complete';await f.store.tick();assert.equal(f.calls.length,0);
  await f.store.run(batch.id,{revision:batch.revision});assert.equal(f.calls.length,1);
 }finally{await f.store.shutdown();}
});

test('guided checkpoints free the queue slot without approval, while failed and uncertain requests are never retried',async()=>{
 const f=await memoryFixture();try{
  let batch=await f.store.create(plan([item({workflow:'guided'}),item(),item()]));await f.store.run(batch.id,{revision:batch.revision});
  const first=[...f.storedJobs.values()][0];Object.assign(first,{active:false,status:'paused',checkpoint:{kind:'manuscript',revision:1,referenceFile:null}});await f.store.tick();assert.equal(f.calls.length,2);
  const second=[...f.storedJobs.values()][1];Object.assign(second,{active:false,status:'failed',requiresRetryConfirmation:true,error:'Provider outcome unknown'});await f.store.tick();assert.equal(f.calls.length,3);
  const third=[...f.storedJobs.values()][2];Object.assign(third,{active:false,status:'complete',requestsUsed:2});await f.store.tick();batch=await f.store.get(batch.id);
  assert.equal(batch.counts.waiting_review,1);assert.equal(batch.counts.attention,1);assert.equal(batch.counts.complete,1);assert.equal(f.resumes.length,0);
  batch=await f.store.pause(batch.id,{revision:batch.revision});await f.store.run(batch.id,{revision:batch.revision});await f.store.tick();assert.equal(f.calls.length,3);assert.equal(f.resumes.length,0);
 }finally{await f.store.shutdown();}
});

test('a lost create acknowledgment reconciles its persisted request ID without a second job',async()=>{
 const f=await memoryFixture({dispatch:async()=>{throw new Error('Lost acknowledgment');}});try{
  const batch=await f.store.create(plan([item()]));await f.store.run(batch.id,{revision:batch.revision});const saved=await f.store.get(batch.id);assert.equal(saved.items[0].jobId,[...f.storedJobs.keys()][0]);assert.equal(saved.items[0].phase,'active');
  const disk=JSON.parse(await readFile(path.join(f.directory,batch.id+'.json'),'utf8'));assert.equal(disk.items[0].clientRequestId,f.calls[0].clientRequestId);await f.store.tick();assert.equal(f.calls.length,1);
 }finally{await f.store.shutdown();}
});

test('an unresolved dispatch cannot be silently recreated and guarded slot contention can wait safely',async()=>{
 const f=await memoryFixture();let attempts=0;
 const store=await createProductionBatchStore({directory:await mkdtemp(path.join(work,'batch-dispatch-')),jobs:f.jobs,loadBook:async()=>null,pollMs:0,dispatchJob:async()=>{attempts++;throw new Error('No matching saved result');}});
 try{let batch=await store.create(plan([item()]));batch=await store.run(batch.id,{revision:batch.revision});assert.equal(batch.items[0].phase,'uncertain');await store.tick();batch=await store.pause(batch.id,{revision:batch.revision});await store.run(batch.id,{revision:batch.revision});assert.equal(attempts,1);}finally{await store.shutdown();await f.store.shutdown();}
 const g=await memoryFixture();let busy=true;
 const guarded=await createProductionBatchStore({directory:await mkdtemp(path.join(work,'batch-guard-')),jobs:g.jobs,loadBook:async()=>null,pollMs:0,dispatchJob:async input=>{if(busy)throw Object.assign(new Error('Slot busy'),{code:'BATCH_SLOT_BUSY'});return g.jobs.create(input);}});
 try{const batch=await guarded.create(plan([item()]));await guarded.run(batch.id,{revision:batch.revision});assert.equal((await guarded.get(batch.id)).items[0].phase,'planned');busy=false;await guarded.tick();assert.equal(g.calls.length,1);}finally{await guarded.shutdown();await g.store.shutdown();}
});

test('editing preserves dispatched identity and cannot lower or hide a changed authorization',async()=>{
 const f=await memoryFixture();try{
  const raw=item({bookId:f.book.id,options:undefined});await assert.rejects(f.store.create(plan([raw,raw])),/only once/);
  let batch=await f.store.create(plan([item(),item()]));batch=await f.store.run(batch.id,{revision:batch.revision});batch=await f.store.pause(batch.id,{revision:batch.revision});
  const requests=batch.items.map(row=>({...row.request,id:row.id,priority:row.priority}));requests[0].options.title='Changed after dispatch';await assert.rejects(f.store.update(batch.id,{...plan(requests),revision:batch.revision}),/original job identity/);
  const job=[...f.storedJobs.values()][0];job.requestLimit=3;await f.store.tick();batch=await f.store.get(batch.id);assert.equal(batch.authorizationChanged,true);await assert.rejects(f.store.run(batch.id,{revision:batch.revision}),/no longer matches/);
 }finally{await f.store.shutdown();}
});

test('startup preserves job identities and counts but pauses dispatch until explicit resume',async()=>{
 const f=await memoryFixture();let resumed;
 try{
  let batch=await f.store.create(plan([item(),item()]));batch=await f.store.run(batch.id,{revision:batch.revision});const job=[...f.storedJobs.values()][0];await f.store.shutdown();Object.assign(job,{status:'paused',active:false});
  resumed=await createProductionBatchStore({directory:f.directory,jobs:f.jobs,loadBook:async()=>null,pollMs:0});batch=await resumed.get(batch.id);assert.equal(batch.status,'paused');assert.equal(batch.requestsUsed,1);await resumed.tick();assert.equal(f.calls.length,1);assert.equal(f.resumes.length,0);
  await resumed.run(batch.id,{revision:batch.revision});assert.deepEqual(f.resumes,[job.id]);assert.equal(f.calls.length,1);
 }finally{await resumed?.shutdown();await f.store.shutdown();}
});

test('corrupt persisted caps prevent startup before any job dispatch',async()=>{
 const f=await memoryFixture();
 try{
  const batch=await f.store.create(plan([item()]));await f.store.shutdown();
  const target=path.join(f.directory,batch.id+'.json'),saved=JSON.parse(await readFile(target,'utf8'));
  for(const altered of [{...saved,authorizedRequests:1},{...saved,items:saved.items.map(row=>({...row,request:{...row.request,requestLimit:51}})),authorizedRequests:51}]){
   await writeFile(target,JSON.stringify(altered));await assert.rejects(createProductionBatchStore({directory:f.directory,jobs:f.jobs,loadBook:async()=>null,pollMs:0}),/invalid|1 to 50/);
   assert.equal(f.calls.length,0);assert.equal(f.resumes.length,0);
  }
 }finally{await f.store.shutdown();}
});

test('real persisted jobs retain counted attempts across batch pause/resume and complete without provider calls',async()=>{
 const root=await mkdtemp(path.join(work,'batch-real-jobs-')),bookDir=path.join(root,'books');await mkdir(bookDir);const calls=[],hold=defer(),entered=defer();let first=true;
 const loadBook=async id=>{try{return JSON.parse(await readFile(path.join(bookDir,id+'.json'),'utf8'));}catch(error){if(error.code==='ENOENT')return null;throw error;}};
 const jobs=await createJobEngine({directory:path.join(root,'jobs'),adapter:{loadBook,async runStep({job,book,step,beginAttempt}){const attempt=await beginAttempt();calls.push({jobId:job.id,number:attempt.number,kind:step.kind});if(first){first=false;entered.resolve();await hold.promise;}let saved=book;if(step.kind==='manuscript'){saved=makeBook(options({...job.options,mode:'ai'}));saved.id=job.bookId;}else if(step.kind==='characters'){saved.characterSheet={file:'fixture-reference.png'};saved.revision++;}else throw new Error('Unexpected fixture step');(saved.productionSteps??=[]).push({jobId:job.id,attemptId:attempt.id});await writeFile(path.join(bookDir,saved.id+'.json'),JSON.stringify(saved));}}});
 const store=await createProductionBatchStore({directory:path.join(root,'batches'),jobs,loadBook,pollMs:0});
 try{
  let batch=await store.create(plan([item(),item()]));batch=await store.run(batch.id,{revision:batch.revision});await entered.promise;batch=await store.pause(batch.id,{revision:batch.revision});hold.resolve();await jobs.waitForIdle();await store.tick();
  batch=await store.get(batch.id);assert.equal(batch.requestsUsed,1);assert.equal(batch.items.filter(row=>row.jobId).length,1);await store.tick();assert.equal(calls.length,1);
  await store.run(batch.id,{revision:batch.revision});await jobs.waitForIdle();await store.tick();await jobs.waitForIdle();await store.tick();batch=await store.get(batch.id);
  assert.equal(batch.status,'complete');assert.equal(batch.requestsUsed,4);assert.equal(calls.length,4);assert.deepEqual(calls.filter(call=>call.jobId===calls[0].jobId).map(call=>call.number),[1,2]);
  const persisted=JSON.parse(await readFile(path.join(root,'batches',batch.id+'.json'),'utf8'));assert.equal(persisted.requestsUsed,4);assert.equal((await jobs.list()).length,2);
 }finally{hold.resolve();await store.shutdown();await jobs.shutdown();}
});

test('queue UI creates no jobs or run requests on open and retains explicit request totals',async()=>{
 const draft=newBatchStory({id:'tanakh-ruth',title:'Ruth'});assert.equal(batchAuthorization([draft]),17);assert.equal(draft.workflow,'guided');
 const calls=[],listeners={},container={innerHTML:'',contains(){return true;},addEventListener(type,callback){listeners[type]=callback;},removeEventListener(type){delete listeners[type];}},ui=mountBatchProduction(container,{api:async(route,method)=>{calls.push([route,method]);return [];},getCatalog:()=>[{id:'tanakh-ruth',title:'Ruth',collection:'tanakh'}],pollMs:0});
 await ui.refresh();assert.ok(calls.every(([route,method])=>route==='/api/batches'&&method===undefined));assert.match(container.innerHTML,/Saving it does not create books or send AI requests/);assert.match(container.innerHTML,/Maximum authorized requests/);assert.doesNotMatch(container.innerHTML,/apiKey|sk-proj/);ui.dispose();assert.deepEqual(listeners,{});
});

test('an in-flight UI refresh cannot replace a focused or newly edited batch form',async()=>{
 const pending=defer(),listeners={},field={},doc={activeElement:field};let html='',paints=0;
 const container={ownerDocument:doc,get innerHTML(){return html;},set innerHTML(value){html=value;paints++;},contains(value){return value===field;},addEventListener(type,callback){listeners[type]=callback;},removeEventListener(type){delete listeners[type];}};
 const ui=mountBatchProduction(container,{api:async()=>pending.promise,getCatalog:()=>[],getBooks:()=>[],pollMs:0});
 const initial=paints;pending.resolve([]);await ui.refresh();assert.equal(paints,initial,'focused form is not repainted');
 listeners.input({target:{value:'My unsaved production plan',hasAttribute:name=>name==='data-batch-name'}});doc.activeElement=null;await ui.refresh();assert.equal(paints,initial,'a dirty draft is not repainted or reloaded');ui.dispose();
});

test('story and existing-book picker choices survive a clean background repaint',async()=>{
 const listeners={},container={innerHTML:'',contains(){return false;},addEventListener(type,callback){listeners[type]=callback;},removeEventListener(type){delete listeners[type];}};
 const catalog=[{id:'tanakh-creation',title:'Creation',collection:'tanakh'},{id:'tanakh-ruth',title:'Ruth',collection:'tanakh'}],books=[{id:'book-one',title:'First book',mode:'ai'},{id:'book-two',title:'Second book',mode:'ai'}];
 const ui=mountBatchProduction(container,{api:async()=>[],getCatalog:()=>catalog,getBooks:()=>books,pollMs:0});
 try{await ui.refresh();
  listeners.change({target:{value:'tanakh-ruth',hasAttribute:name=>name==='data-batch-story'}});
  listeners.change({target:{value:'book-two',hasAttribute:name=>name==='data-batch-existing'}});
  await ui.refresh();await ui.refresh();
  assert.match(container.innerHTML,/<option value="tanakh-ruth" selected>/);assert.match(container.innerHTML,/<option value="book-two" selected>/);
  assert.match(container.innerHTML,/each book’s request limit/);assert.doesNotMatch(container.innerHTML,/spending limit/);
 }finally{ui.dispose();}
});
