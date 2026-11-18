import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {createJobEngine} from './jobs.mjs';
import {options,makeBook} from './core.mjs';

const app=fileURLToPath(new URL('../',import.meta.url)),work=path.resolve(app,'../../work');
const settings={storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',layout:'facing',mode:'ai'};
const plan={options:settings,quality:'draft',scope:'book',requestLimit:14};
const defer=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function fixture({books=new Map(),directory,hook,oneSlot=false}={}){
 directory??=await mkdtemp(path.join(work,'jobs-fixture-'));const claimed=new Set(),calls=[];let slotBusy=false;
 const adapter={
  async loadBook(id){return structuredClone(books.get(id)||null);},
  claimBook(id){assert.ok(!claimed.has(id),'one active job per book');claimed.add(id);return()=>claimed.delete(id);},
  async runStep({job,book,step,beginAttempt}){
   if(oneSlot&&slotBusy){const error=new Error('Slot busy');error.code='BUSY';throw error;}slotBusy=true;
   try{
   const attempt=await beginAttempt();
   const disk=JSON.parse(await readFile(path.join(directory,job.id+'.json'),'utf8'));assert.equal(disk.requestsUsed,attempt.number,'count must be durable before contacting a provider');
   calls.push({job,step,attempt});if(hook)await hook({job,step,attempt,phase:'beforeSave'});
   let saved=book;
   if(step.kind==='manuscript'){saved=makeBook(options(settings));saved.id=job.bookId;}
   else{saved.revision++;if(step.kind==='characters')saved.characterSheet={file:'reference-'+attempt.id+'.png'};else saved.scenes.find(s=>s.index===step.scene).image={file:'scene-'+attempt.id+'.png',reference:saved.characterSheet.file};}
   (saved.productionSteps??=[]).push({jobId:job.id,attemptId:attempt.id});books.set(saved.id,structuredClone(saved));
   if(hook)await hook({job,step,attempt,phase:'afterSave'});
   }finally{slotBusy=false;}
  }
 };
 const engine=await createJobEngine({directory,adapter});return {engine,books,directory,calls,claimed};
}

test('concurrent creation retries and retries after restart share one persisted job and paid sequence',async()=>{
 const f=await fixture(),input={...plan,scope:'foundation',requestLimit:2,clientRequestId:randomUUID()};
 const results=await Promise.all(Array.from({length:8},()=>f.engine.create(input)));
 assert.equal(new Set(results.map(j=>j.id)).size,1);await f.engine.waitForIdle();assert.equal(f.calls.length,2);assert.equal((await f.engine.list()).length,1);
 const disk=JSON.parse(await readFile(path.join(f.directory,results[0].id+'.json'),'utf8'));assert.equal(disk.clientRequestId,input.clientRequestId);assert.match(disk.requestFingerprint,/^[0-9a-f]{64}$/);
 await f.engine.shutdown();const restored=await fixture({books:f.books,directory:f.directory}),retry=await restored.engine.create(input);
 assert.equal(retry.id,results[0].id);assert.equal(retry.status,'complete');assert.equal(retry.requestsUsed,2);await restored.engine.waitForIdle();assert.equal(restored.calls.length,0);assert.equal((await restored.engine.list()).length,1);
});

test('request identity compares normalized creation inputs and survives explicit cap increases',async()=>{
 const f=await fixture(),input={...plan,options:{...settings,title:'Ruth in the Fields'},scope:'foundation',requestLimit:1,clientRequestId:randomUUID()};
 const job=await f.engine.create(input);await f.engine.waitForIdle(job.id);
 const equivalent={...input,clientRequestId:input.clientRequestId.toUpperCase(),options:{layout:'facing',title:'  Ruth in the Fields  ',style:settings.style,age:settings.age,storyId:settings.storyId,ignored:'not a production setting'}};
 assert.equal((await f.engine.create(equivalent)).id,job.id);
 for(const changed of [{options:{...input.options,title:'A Different Book'}},{quality:'print'},{scope:'book'},{requestLimit:2},{options:undefined,bookId:job.bookId}]){
  await assert.rejects(f.engine.create({...input,...changed}),e=>e.status===409&&e.job.id===job.id);
 }
 assert.equal(f.calls.length,1);await f.engine.resume(job.id,{requestLimit:2});await f.engine.waitForIdle(job.id);
 const retry=await f.engine.create(input);assert.equal(retry.id,job.id);assert.equal(retry.requestLimit,2);assert.equal(retry.requestsUsed,2);assert.equal(f.calls.length,2);
 for(const clientRequestId of [null,'',123,'not-a-uuid','------------------------------------'])await assert.rejects(f.engine.create({...input,clientRequestId}),/UUID/);
 assert.equal((await f.engine.list()).length,1);
});

test('request cap is persisted before calls and only an explicit increase permits more attempts',async()=>{
 const f=await fixture(),created=await f.engine.create({...plan,requestLimit:2,apiKey:'never-save-this-fake-key'});await f.engine.waitForIdle(created.id);
 let job=await f.engine.get(created.id);assert.equal(job.status,'limit_reached');assert.equal(job.requestsUsed,2);assert.equal(f.calls.length,2);assert.equal(f.claimed.size,0);
 const disk=await readFile(path.join(f.directory,job.id+'.json'),'utf8');assert.ok(!disk.includes('never-save-this-fake-key'));assert.equal(JSON.parse(disk).requestsUsed,2);
 await assert.rejects(f.engine.create({bookId:job.bookId,requestLimit:14}),e=>e.status===409&&e.job.id===job.id);
 assert.equal((await f.engine.resume(job.id)).status,'limit_reached');assert.equal(f.calls.length,2);
 await assert.rejects(f.engine.resume(job.id,{requestLimit:1}),/cannot be lowered/);
 await f.engine.resume(job.id,{requestLimit:3});await f.engine.waitForIdle(job.id);job=await f.engine.get(job.id);
 assert.equal(job.requestsUsed,3);assert.equal(job.completedImages,1);assert.equal(job.status,'limit_reached');assert.equal(job.limitChanges[0].from,2);assert.equal(f.calls.length,3);
});

test('pause waits for the current paid step to save and releases the book without starting another',async()=>{
 const entered=defer(),finish=defer();const f=await fixture({hook:async({phase})=>{if(phase==='beforeSave'){entered.resolve();await finish.promise;}}});
 const job=await f.engine.create(plan);await entered.promise;assert.equal(f.claimed.size,1);assert.equal((await f.engine.pause(job.id)).status,'pausing');finish.resolve();await f.engine.waitForIdle(job.id);
 const paused=await f.engine.get(job.id);assert.equal(paused.status,'paused');assert.equal(paused.requestsUsed,1);assert.ok(f.books.has(job.bookId));assert.equal(f.calls.length,1);assert.equal(f.claimed.size,0);
});

test('provider contention waits without consuming a request and continues when the slot is free',async()=>{
 const entered=defer(),finish=defer();let held=false;
 const f=await fixture({oneSlot:true,hook:async({phase})=>{if(phase==='beforeSave'&&!held){held=true;entered.resolve();await finish.promise;}}});
 const first=await f.engine.create({...plan,scope:'foundation',requestLimit:2});await entered.promise;
 const second=await f.engine.create({...plan,scope:'foundation',requestLimit:2});
 const waiting=await until(async()=>{const j=await f.engine.get(second.id);return j.status==='queued'&&j.message.includes('slot')&&j;});assert.equal(waiting.requestsUsed,0);assert.equal(waiting.active,true);
 finish.resolve();await f.engine.waitForIdle();assert.equal((await f.engine.get(first.id)).status,'complete');assert.equal((await f.engine.get(second.id)).status,'complete');
 assert.equal(f.calls.filter(c=>c.job.id===second.id).length,2);assert.equal((await f.engine.get(second.id)).requestsUsed,2);
});

test('restart marks uncertain work interrupted and never retries until the user explicitly authorizes it',async()=>{
 const entered=defer(),hang=defer();const first=await fixture({hook:async({phase})=>{if(phase==='beforeSave'){entered.resolve();await hang.promise;}}});
 const input={...plan,requestLimit:2,clientRequestId:randomUUID()},job=await first.engine.create(input);await entered.promise;await first.engine.shutdown({wait:false});
 const second=await fixture({books:first.books,directory:first.directory});let restored=await second.engine.get(job.id);
 assert.equal(restored.status,'interrupted');assert.equal(restored.requiresRetryConfirmation,true);assert.equal(restored.requestsUsed,1);assert.equal(second.calls.length,0);
 const creationRetry=await second.engine.create(input);assert.equal(creationRetry.id,job.id);assert.equal(creationRetry.status,'interrupted');assert.equal(creationRetry.requestsUsed,1);assert.equal((await second.engine.list()).length,1);assert.equal(second.calls.length,0);
 await assert.rejects(second.engine.resume(job.id),e=>e.status===409&&e.job.requiresRetryConfirmation);
 assert.equal(second.calls.length,0);await second.engine.resume(job.id,{confirmRetry:true});await second.engine.waitForIdle(job.id);restored=await second.engine.get(job.id);
 assert.equal(restored.requestsUsed,2);assert.equal(restored.status,'limit_reached');assert.equal(second.calls.length,1);
});

test('failed requests stop without retry; saved results reconcile without consuming a second request',async()=>{
 let fail=true;const f=await fixture({hook:async({phase})=>{if(phase==='afterSave'&&fail){fail=false;throw new Error('Simulated disconnect after saving');}}});
 const job=await f.engine.create({...plan,scope:'foundation',requestLimit:2});await f.engine.waitForIdle(job.id);
 const recovered=await f.engine.get(job.id);assert.equal(recovered.status,'failed');assert.equal(recovered.requiresRetryConfirmation,false);assert.equal(recovered.requestsUsed,1);assert.equal(f.calls.length,1);
 await f.engine.resume(job.id);await f.engine.waitForIdle(job.id);const done=await f.engine.get(job.id);assert.equal(done.status,'complete');assert.equal(done.requestsUsed,2);assert.equal(f.calls.filter(c=>c.step.kind==='manuscript').length,1);
 const g=await fixture({hook:async()=>{throw new Error('Mock provider failure: secret must not be persisted');}}),failed=await g.engine.create(plan);await g.engine.waitForIdle(failed.id);
 assert.equal((await g.engine.get(failed.id)).requiresRetryConfirmation,true);assert.equal(g.calls.length,1);await assert.rejects(g.engine.resume(failed.id),e=>e.status===409);assert.equal(g.calls.length,1);
 assert.ok(!(await readFile(path.join(g.directory,failed.id+'.json'),'utf8')).includes('secret must not be persisted'));
});

test('resume skips saved artwork and blocks reference drift instead of silently replacing pages',async()=>{
 const original=makeBook(options(settings));original.characterSheet={file:'canonical.png'};original.scenes[0].image={file:'existing.png',reference:'canonical.png'};
 const books=new Map([[original.id,original]]),entered=defer(),finish=defer();const f=await fixture({books,hook:async({phase})=>{if(phase==='beforeSave'){entered.resolve();await finish.promise;}}});
 const job=await f.engine.create({bookId:original.id,requestLimit:14});await entered.promise;await f.engine.pause(job.id);finish.resolve();await f.engine.waitForIdle(job.id);
 assert.equal(f.calls[0].step.scene,2);assert.equal(f.books.get(original.id).scenes[0].image.file,'existing.png');
 f.books.get(original.id).characterSheet={file:'changed.png'};const blocked=await f.engine.resume(job.id);assert.equal(blocked.status,'blocked');assert.match(blocked.error,/reference/);assert.equal(f.calls.length,1);
});

test('locked missing artwork blocks without an attempt and resumes only after it is unlocked',async()=>{
 const book=makeBook(options(settings));book.characterSheet={file:'canonical.png'};
 book.scenes[0].image={file:'finished.png',reference:'canonical.png'};book.scenes[0].design.image.locked=true;
 book.scenes[1].design.image.locked=true;
 const f=await fixture({books:new Map([[book.id,book]])}),job=await f.engine.create({bookId:book.id,requestLimit:1});await f.engine.waitForIdle(job.id);
 const blocked=await f.engine.get(job.id);assert.equal(blocked.status,'blocked');assert.equal(blocked.requestsUsed,0);assert.equal(f.calls.length,0);assert.match(blocked.error,/Unlock scene 2 artwork/);
 assert.equal((await f.engine.resume(job.id)).status,'blocked');assert.equal(f.calls.length,0);
 f.books.get(book.id).scenes[1].design.image.locked=false;
 await f.engine.resume(job.id);await f.engine.waitForIdle(job.id);const resumed=await f.engine.get(job.id);
 assert.equal(resumed.requestsUsed,1);assert.equal(resumed.completedImages,2);assert.equal(resumed.status,'limit_reached');assert.equal(f.calls[0].step.scene,2);assert.equal(f.books.get(book.id).scenes[0].image.file,'finished.png');
});

test('invalid limits and duplicate active starts fail before any additional request',async()=>{
 const f=await fixture();for(const requestLimit of [0,51,1.5,'14',null])await assert.rejects(f.engine.create({...plan,requestLimit}),/request limit/);
 assert.equal(f.calls.length,0);
 const book=makeBook(options(settings));f.books.set(book.id,book);const job=await f.engine.create({bookId:book.id,scope:'foundation',requestLimit:1});
 await assert.rejects(f.engine.create({bookId:book.id,requestLimit:14}),e=>e.status===409);await f.engine.waitForIdle(job.id);assert.equal(f.calls.length,1);
});

test('guided jobs require manuscript and exact character approvals before page art, without spending requests on approvals',async()=>{
 const f=await fixture(),input={...plan,workflow:'guided',clientRequestId:randomUUID()},created=await f.engine.create(input);await f.engine.waitForIdle(created.id);
 let job=await f.engine.get(created.id);assert.equal(job.workflow,'guided');assert.equal(job.status,'paused');assert.equal(job.stage,'review_manuscript');assert.equal(job.active,false);assert.deepEqual(job.checkpoint,{kind:'manuscript',revision:1,referenceFile:null});assert.equal(f.calls.length,1);assert.equal(f.claimed.size,0);
 assert.equal((await f.engine.create(input)).id,job.id);await assert.rejects(f.engine.create({...input,workflow:'automatic'}),e=>e.status===409);assert.equal((await f.engine.resume(job.id)).stage,'review_manuscript');assert.equal(f.calls.length,1);
 await f.engine.resume(job.id,{approval:job.checkpoint});await f.engine.waitForIdle(job.id);job=await f.engine.get(job.id);
 assert.equal(job.stage,'review_characters');assert.equal(job.requestsUsed,2);assert.equal(f.calls.length,2);assert.equal(f.claimed.size,0);assert.equal(job.completedImages,0);assert.equal(job.checkpoint.referenceFile,f.books.get(job.bookId).characterSheet.file);
 await assert.rejects(f.engine.resume(job.id,{approval:{...job.checkpoint,referenceFile:'different.png'}}),e=>e.status===409);assert.equal((await f.engine.resume(job.id)).stage,'review_characters');assert.equal(f.calls.length,2);
 await f.engine.resume(job.id,{approval:job.checkpoint});await f.engine.waitForIdle(job.id);job=await f.engine.get(job.id);
 assert.equal(job.status,'complete');assert.equal(job.checkpoint,null);assert.equal(job.requestsUsed,14);assert.equal(job.completedImages,12);assert.equal(f.calls.length,14);assert.deepEqual(f.calls.map(c=>c.step.kind),['manuscript','characters',...Array(12).fill('illustration')]);assert.equal(f.claimed.size,0);
 assert.equal(job.approvals.manuscript.revision,1);assert.equal(job.approvals.characters.revision,2);assert.ok(f.calls.slice(2).every(c=>c.step.referenceFile===job.approvals.characters.referenceFile));
});

test('guided checkpoints refresh after edits and accept a manually supplied reference without generating another',async()=>{
 const f=await fixture(),created=await f.engine.create({...plan,workflow:'guided',requestLimit:2});await f.engine.waitForIdle(created.id);
 const before=await f.engine.get(created.id),book=f.books.get(before.bookId);book.scenes[0].text='Ruth chose to walk beside Naomi.';book.characterGuide='Ruth wears a rust-colored shawl.';book.characterSheet={file:'uploaded-reference.png'};book.revision++;
 let job=(await f.engine.list())[0];assert.equal(job.stage,'review_manuscript');assert.equal(job.checkpoint.revision,book.revision);assert.equal(job.checkpoint.referenceFile,'uploaded-reference.png');await assert.rejects(f.engine.resume(job.id,{approval:before.checkpoint}),e=>e.status===409&&e.job.checkpoint.revision===book.revision);assert.equal(f.calls.length,1);
 job=await f.engine.resume(job.id,{approval:job.checkpoint});assert.equal(job.stage,'review_characters');assert.equal(job.requestsUsed,1);assert.equal(f.calls.length,1);
 const previous=job.checkpoint;book.characterSheet={file:'reviewed-upload.png'};book.revision++;
 job=await f.engine.get(job.id);assert.equal(job.checkpoint.referenceFile,'reviewed-upload.png');await assert.rejects(f.engine.resume(job.id,{approval:previous}),e=>e.status===409);assert.equal(f.calls.length,1);
 await f.engine.resume(job.id,{approval:job.checkpoint});await f.engine.waitForIdle(job.id);job=await f.engine.get(job.id);
 assert.equal(job.status,'limit_reached');assert.equal(job.requestsUsed,2);assert.equal(f.calls[1].step.kind,'illustration');assert.equal(f.calls[1].step.referenceFile,'reviewed-upload.png');assert.equal(f.books.get(book.id).characterSheet.file,'reviewed-upload.png');
 // Character-detail/style changes require a fresh character approval, but do not erase paid attempts.
 const edited=f.books.get(book.id),approvedGuide=edited.characterGuide,approvedStyle=edited.style;edited.characterGuide+=' Brown sandals.';edited.style='Warm gouache';edited.revision++;
 job=await f.engine.get(job.id);assert.equal(job.stage,'review_characters');assert.equal(job.checkpoint.revision,edited.revision);assert.equal(job.requestsUsed,2);assert.equal((await f.engine.resume(job.id)).stage,'review_characters');
 edited.characterGuide=approvedGuide;edited.style=approvedStyle;edited.revision++;job=await f.engine.get(job.id);assert.equal(job.checkpoint,null);assert.equal(job.stage,'illustration');assert.equal(job.status,'paused');assert.equal(f.calls.length,2,'restoring exactly approved content updates the checkpoint without starting requests');
 // Existing artwork from a different reference must still block after an explicit new approval.
 edited.characterSheet={file:'replacement-after-art.png'};edited.revision++;job=await f.engine.get(job.id);
 const blocked=await f.engine.resume(job.id,{approval:job.checkpoint,requestLimit:3});assert.equal(blocked.status,'blocked');assert.match(blocked.error,/another reference/);assert.equal(f.calls.length,2);
});

test('guided approvals survive restart and renewed manuscript edits require both reviews again',async()=>{
 const first=await fixture(),created=await first.engine.create({...plan,workflow:'guided',scope:'foundation',requestLimit:2});await first.engine.waitForIdle(created.id);
 const checkpoint=(await first.engine.get(created.id)).checkpoint;await first.engine.shutdown();
 const second=await fixture({books:first.books,directory:first.directory});let job=await second.engine.get(created.id);assert.deepEqual(job.checkpoint,checkpoint);assert.equal(second.calls.length,0);assert.equal(second.claimed.size,0);
 await second.engine.resume(job.id,{approval:job.checkpoint});await second.engine.waitForIdle(job.id);job=await second.engine.get(job.id);assert.equal(job.stage,'review_characters');assert.equal(second.calls.length,1);await second.engine.shutdown();
 const third=await fixture({books:second.books,directory:second.directory});job=await third.engine.get(job.id);assert.equal(job.stage,'review_characters');assert.equal(third.calls.length,0);
 const oldCharacterApproval=job.checkpoint,book=third.books.get(job.bookId);book.scenes[11].text='Ruth shared the harvest with Naomi.';book.revision++;
 job=await third.engine.get(job.id);assert.equal(job.stage,'review_manuscript');await assert.rejects(third.engine.resume(job.id,{approval:oldCharacterApproval}),e=>e.status===409);
 job=await third.engine.resume(job.id,{approval:job.checkpoint});assert.equal(job.stage,'review_characters');assert.equal(job.requestsUsed,2);
 job=await third.engine.resume(job.id,{approval:job.checkpoint});assert.equal(job.status,'complete');assert.equal(job.requestsUsed,2);assert.equal(third.calls.length,0);assert.equal(job.approvals.manuscript.revision,book.revision);assert.equal(job.approvals.characters.revision,book.revision);
});

test('guided approvals cannot raise a cap or repeat a reference already saved after a disconnected request',async()=>{
 const f=await fixture({hook:async({step,phase})=>{if(step.kind==='characters'&&phase==='afterSave')throw new Error('Disconnected after saving reference');}}),created=await f.engine.create({...plan,workflow:'guided',scope:'foundation',requestLimit:1});await f.engine.waitForIdle(created.id);
 let job=await f.engine.get(created.id);job=await f.engine.resume(job.id,{approval:job.checkpoint});assert.equal(job.status,'limit_reached');assert.equal(job.requestsUsed,1);assert.equal(f.calls.length,1);assert.equal(job.requestLimit,1);
 await f.engine.resume(job.id,{requestLimit:2});await f.engine.waitForIdle(job.id);job=await f.engine.get(job.id);
 assert.equal(job.stage,'review_characters');assert.equal(job.status,'paused');assert.equal(job.requiresRetryConfirmation,false);assert.equal(job.requestsUsed,2);assert.equal(f.calls.length,2);assert.equal(job.attempts[1].status,'saved');assert.equal(f.claimed.size,0);
 job=await f.engine.resume(job.id,{approval:job.checkpoint});assert.equal(job.status,'complete');assert.equal(f.calls.length,2);assert.deepEqual(job.limitChanges.map(c=>[c.from,c.to]),[[1,2]]);
});

test('legacy jobs and omitted workflow remain automatic while invalid workflows fail before any request',async()=>{
 const f=await fixture();for(const workflow of [null,'',false,'guided-ish'])await assert.rejects(f.engine.create({...plan,workflow}),/workflow/);assert.equal(f.calls.length,0);
 const input={...plan,scope:'foundation',requestLimit:2,clientRequestId:randomUUID()},created=await f.engine.create(input);await f.engine.waitForIdle(created.id);
 assert.equal((await f.engine.get(created.id)).status,'complete');assert.equal(f.calls.length,2);await f.engine.shutdown();
 const filename=path.join(f.directory,created.id+'.json'),legacy=JSON.parse(await readFile(filename,'utf8'));delete legacy.workflow;delete legacy.checkpoint;delete legacy.approvals;await writeFile(filename,JSON.stringify(legacy));
 const restored=await fixture({books:f.books,directory:f.directory}),job=await restored.engine.create({...input,workflow:'automatic'});assert.equal(job.id,created.id);assert.equal(job.workflow,'automatic');assert.equal(job.checkpoint,null);assert.equal(restored.calls.length,0);
});

async function freePort(){const server=createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));const port=server.address().port;await new Promise(r=>server.close(r));return port;}
async function until(fn){for(let i=0;i<300;i++){const result=await fn();if(result)return result;await new Promise(r=>setTimeout(r,10));}throw new Error('Timed out waiting for isolated job fixture.');}
test('HTTP jobs persist progress, enforce caps, pause safely and survive server restart with no real key', {timeout:20000},async()=>{
 const scratch=await mkdtemp(path.join(work,'jobs-http-fixture-')),envFile=path.join(scratch,'test.env'),port=await freePort();await writeFile(envFile,'OPENAI_API_KEY=offline-fake-key-only\n');
 const manuscript={scenes:Array.from({length:12},(_,i)=>({text:'Ruth and Naomi walked together.',art:'Two people walk in a field.',source:'Ruth 1'})),parentNote:'An original retelling.',discussion:['Who helped?','What changed?','How can we help?'],characterGuide:'Ruth wears a blue shawl.',description:'A gentle story about belonging.',keywords:['ruth story','kindness','family read aloud','harvest story','bible picture book','young readers','tanakh']};
 const bootstrap=`const draft=${JSON.stringify(manuscript)};globalThis.fetch=async(url,init)=>{if(!url.startsWith('https://api.openai.com/'))throw new Error('Network blocked in test');console.log('MOCK_JOB_REQUEST');await new Promise(r=>setTimeout(r,250));return new Response(JSON.stringify(url.endsWith('/responses')?{status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(draft)}]}],model:'offline-test'}:{data:[{b64_json:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWb0AAAAASUVORK5CYII='}]}),{status:200});};await import(${JSON.stringify(new URL('../server.mjs',import.meta.url).href)});`;
 let child,output='';
 async function start(){output='';child=spawn(process.execPath,['--input-type=module','-e',bootstrap],{cwd:app,env:{...process.env,PORT:String(port),SHUMI_DATA_DIR:scratch,SHUMI_ENV_FILE:envFile,OPENAI_API_KEY:''},windowsHide:true,stdio:['ignore','pipe','pipe']});child.stdout.on('data',v=>output+=v);let errors='';child.stderr.on('data',v=>errors+=v);await until(()=>{if(child.exitCode!==null)throw new Error(errors);return output.includes('Shumi Book Studio');});}
 async function stop(){if(child&&child.exitCode===null){const exited=new Promise(r=>child.once('exit',r));child.kill();await exited;}}
 const origin='http://127.0.0.1:'+port;
 async function api(route,method='GET',body){const response=await fetch(origin+route,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});return {status:response.status,data:await response.json()};}
 try{
  await start();assert.equal((await api('/api/health')).data.durableJobs,true);
  const creationInput={...plan,requestLimit:2,scope:'foundation',clientRequestId:randomUUID()};
  const created=await api('/api/jobs','POST',creationInput);assert.equal(created.status,202);const id=created.data.id;
  const creationRetries=await Promise.all([api('/api/jobs','POST',creationInput),api('/api/jobs','POST',creationInput)]);assert.ok(creationRetries.every(r=>r.status===202&&r.data.id===id));
  assert.equal((await api('/api/jobs','POST',{...creationInput,quality:'print'})).status,409);
  await until(async()=>{const j=(await api('/api/jobs/'+id)).data;return j.activeStep&&j;});
  assert.equal((await api('/api/books/'+created.data.bookId,'PATCH',{})).status,409);
  await api('/api/jobs/'+id+'/pause','POST',{});const paused=await until(async()=>{const j=(await api('/api/jobs/'+id)).data;return j.status==='paused'&&j;});assert.equal(paused.requestsUsed,1);assert.equal((await api('/api/books/'+paused.bookId)).status,200);
  await stop();await start();const saved=(await api('/api/jobs/'+id)).data;assert.equal(saved.status,'paused');assert.equal(saved.requestsUsed,1);
  const restoredCreation=(await api('/api/jobs','POST',creationInput)).data;assert.equal(restoredCreation.id,id);assert.equal(restoredCreation.status,'paused');assert.equal((output.match(/MOCK_JOB_REQUEST/g)||[]).length,0);
  await api('/api/jobs/'+id+'/resume','POST',{});const done=await until(async()=>{const j=(await api('/api/jobs/'+id)).data;return j.status==='complete'&&j;});assert.equal(done.requestsUsed,2);assert.equal((output.match(/MOCK_JOB_REQUEST/g)||[]).length,1);
  assert.equal((await api('/api/jobs')).data.length,1);assert.equal((await api('/api/books/'+done.bookId)).data.characterSheet.width,1);
  const lockedBook=(await api('/api/books/'+done.bookId)).data;lockedBook.scenes[0].design.image.locked=true;
  const lockedSave=await api('/api/books/'+done.bookId,'PATCH',{revision:lockedBook.revision,title:lockedBook.title,scenes:lockedBook.scenes});assert.equal(lockedSave.status,200);
  for(const action of ['illustrate','edit-image','restore-image']){const blocked=await api('/api/books/'+done.bookId+'/'+action,'POST',{revision:lockedSave.data.revision,scene:1,quality:'draft',instruction:'Warm the sky',file:'missing.png'});assert.equal(blocked.status,409);assert.match(blocked.data.error,/Unlock scene 1 artwork/);}
  assert.equal((output.match(/MOCK_JOB_REQUEST/g)||[]).length,1,'locked manual actions must not call the provider');
  const interrupted=await api('/api/jobs','POST',{...plan,requestLimit:2});const jid=interrupted.data.id;await until(async()=>{const j=(await api('/api/jobs/'+jid)).data;return j.activeStep&&j;});await stop();await start();
  const restored=(await api('/api/jobs/'+jid)).data;assert.equal(restored.status,'interrupted');assert.equal(restored.requestsUsed,1);assert.equal((await api('/api/jobs/'+jid+'/resume','POST',{})).status,409);assert.equal((output.match(/MOCK_JOB_REQUEST/g)||[]).length,0);
 }finally{await stop();}
});
