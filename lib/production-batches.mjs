import {mkdir,readdir,readFile,open,rename} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {options as bookOptions} from './core.mjs';
import {productionRequestCount,sceneCountFor} from '../public/book-length.js';

export const BATCH_LIMITS=Object.freeze({batches:50,items:20,requestsPerItem:50,authorizedRequests:1000});
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const active=new Set(['queued','running','pausing']);
const problematic=new Set(['failed','interrupted','blocked','limit_reached']);
const copy=value=>structuredClone(value),now=()=>new Date().toISOString();
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const cap=value=>{if(!Number.isInteger(value)||value<1||value>50)throw fail('Each book needs an explicit request limit from 1 to 50.');return value;};
function label(value,fallback){if(value===undefined)return fallback;if(typeof value!=='string'||!value.trim()||value.length>120)throw fail('Use a batch name from 1 to 120 characters.');return value.trim();}

/** Local orchestration only. Existing job records remain the authority for attempts and approvals. */
export async function createProductionBatchStore({directory,jobs,loadBook,dispatchJob,resumeJob,pollMs=500}={}){
 if(!directory||!jobs||typeof loadBook!=='function')throw new Error('Batch production needs a directory, job engine and book loader.');
 await mkdir(directory,{recursive:true});
 const batches=new Map();let tail=Promise.resolve(),timer=null,closing=false,storageFault=false;
 const locked=fn=>{const task=tail.then(fn);tail=task.catch(()=>{});return task;};
 async function persist(batch){
  batch.updatedAt=now();const target=path.join(directory,batch.id+'.json'),temp=target+'.'+randomUUID()+'.tmp';
  try{const handle=await open(temp,'wx');try{await handle.writeFile(JSON.stringify(batch,null,2));await handle.sync();}finally{await handle.close();}await rename(temp,target);}catch(error){storageFault=true;throw error;}
 }
 function lookup(id){const batch=UUID.test(id||'')&&batches.get(id);if(!batch)throw fail('Production batch not found.',404);return batch;}
 function revision(batch,input){if(input?.revision!==batch.revision)throw fail('This batch plan changed. Refresh it before continuing.',409);}
 function healthy(){if(closing||storageFault)throw fail('Batch dispatch is stopped. Restore local storage and restart safely before continuing.',409);}
 async function normalizedItem(raw,prior){
  if(!raw||typeof raw!=='object'||Array.isArray(raw)||Boolean(raw.options)===Boolean(raw.bookId))throw fail('Each batch item needs either new-book options or an existing AI book.');
  const requestLimit=cap(raw.requestLimit),quality=raw.quality,workflow=raw.workflow,writingMode=raw.writingMode,scope=raw.scope||'book';
  if(!['draft','print'].includes(quality)||!['guided','automatic'].includes(workflow)||!['standard','polished'].includes(writingMode)||!['book','foundation'].includes(scope))throw fail('Choose quality, workflow, writing mode and scope for every book.');
  const priority=raw.priority??0;if(!Number.isInteger(priority)||priority<0||priority>100)throw fail('Priorities must be whole numbers from 0 to 100.');
  let request,title,estimatedRequests;
  if(raw.bookId){
   if(!UUID.test(raw.bookId)||writingMode==='polished')throw fail('Existing books need a valid ID and single-draft mode; batch production will not rewrite their manuscripts.');
   const book=await loadBook(raw.bookId);if(!book||book.deletedAt||book.mode!=='ai'||!Array.isArray(book.scenes)||book.scenes.some(scene=>!scene.text?.trim()||!scene.art?.trim()))throw fail('Choose an active book with a complete AI manuscript.');
   sceneCountFor(book);title=book.title;request={bookId:book.id,requestLimit,quality,workflow,writingMode,scope};
   estimatedRequests=(book.characterSheet?0:1)+(scope==='foundation'?0:book.scenes.filter(scene=>!scene.image).length);
  }else{
   const o=bookOptions({...raw.options,mode:'ai'}),options={storyId:o.story.id,title:o.title,age:o.age,style:o.style,layout:o.layout,sceneCount:o.sceneCount,format:o.format,...(o.author?{author:o.author}:{}),...(o.imprint?{imprint:o.imprint}:{}),...(o.storyDirection?{storyDirection:o.storyDirection}:{}),...(o.referenceStyle?{referenceStyle:o.referenceStyle}:{})};
   title=o.title;request={options,requestLimit,quality,workflow,writingMode,scope};estimatedRequests=productionRequestCount({...options,scope,writingMode});
  }
  if(prior&&(prior.jobId||prior.phase!=='planned')&&!equal(prior.request,request))throw fail('A dispatched item keeps its original job identity and spending plan. Review that job directly; only undispatched requests can be edited.',409);
  return prior?{...copy(prior),priority,title,estimatedRequests,request}:{id:raw.id&&UUID.test(raw.id)?raw.id:randomUUID(),clientRequestId:randomUUID(),priority,title,estimatedRequests,request,phase:'planned',jobId:null,job:null,error:null,dispatchStartedAt:null,resumeEligible:false};
 }
 async function normalizePlan(input,prior){
  if(!input||!Array.isArray(input.items)||input.items.length<1||input.items.length>20)throw fail('Plan between 1 and 20 books per batch.');
  const old=new Map(prior?.items.map(item=>[item.id,item])||[]),ids=new Set(),books=new Set(),items=[];
  for(const raw of input.items){
   if(raw.id!==undefined&&!UUID.test(raw.id))throw fail('Use a valid batch item ID.');
   const item=await normalizedItem(raw,old.get(raw.id));if(ids.has(item.id))throw fail('A batch item appears more than once.');ids.add(item.id);
   if(item.request.bookId){if(books.has(item.request.bookId))throw fail('Add an existing book only once per batch.');books.add(item.request.bookId);}
   items.push(item);
  }
  if(prior?.items.some(item=>(item.jobId||item.phase!=='planned')&&!ids.has(item.id)))throw fail('Dispatched items stay in the batch history; remove only undispatched items.',409);
  const authorizedRequests=items.reduce((sum,item)=>sum+item.request.requestLimit,0);
  if(input.authorizedRequests!==authorizedRequests||authorizedRequests>1000)throw fail('Confirm the exact total request authorization: the sum of every item’s request cap. This is not a dollar budget.');
  return {name:label(input.name,prior?.name||'My production batch'),items:items.map((item,order)=>({...item,order})),authorizedRequests};
 }
 function jobView(job){return {id:job.id,bookId:job.bookId,title:job.title,status:job.status,stage:job.stage,active:job.active||active.has(job.status),checkpoint:copy(job.checkpoint||null),requestsUsed:job.requestsUsed,requestLimit:job.requestLimit,completedImages:job.completedImages,totalImages:job.totalImages,requiresRetryConfirmation:job.requiresRetryConfirmation===true,message:job.message||'',error:job.error||null};}
 function itemState(item,job){
  item.jobId=job.id;item.job=jobView(job);item.error=null;
  item.phase=job.status==='complete'?'complete':active.has(job.status)?'active':job.checkpoint?'waiting_review':problematic.has(job.status)||job.requiresRetryConfirmation?'attention':'paused';
  if(item.phase==='complete'||item.phase==='waiting_review'||item.phase==='attention')item.resumeEligible=false;
 }
 async function reconcile(batch,allJobs){
  const before=JSON.stringify(batch);let missing=false;
  for(const item of batch.items){
   const job=allJobs.find(job=>job.clientRequestId===item.clientRequestId);
   if(job){if(item.jobId&&item.jobId!==job.id)throw fail('A batch job identity conflicts with its saved request.',409);if(['creating','uncertain'].includes(item.phase)&&job.status==='paused'&&!job.checkpoint&&!job.requiresRetryConfirmation)item.resumeEligible=true;itemState(item,job);}
   else if(item.jobId||item.phase==='creating'||item.phase==='uncertain'){item.phase='uncertain';item.error='The dispatch outcome cannot be matched to a saved job. No new request was made. Check the job store before retrying.';item.resumeEligible=false;missing=true;}
  }
  batch.requestsUsed=batch.items.reduce((sum,item)=>sum+(item.job?.requestsUsed||0),0);
  batch.authorizationChanged=batch.items.some(item=>item.job&&item.job.requestLimit!==item.request.requestLimit);
  if(batch.authorizationChanged&&batch.status==='running'){batch.status='paused';batch.message='A job’s request cap changed outside this batch. Review its spending plan before dispatching another book.';}
  else if(batch.items.every(item=>item.phase==='complete')){batch.status='complete';batch.message='Every requested job is complete. Open each book for editorial and publication review.';}
  else if(batch.status==='running')batch.message=missing?'One dispatch needs reconciliation. Other untouched items can continue.':batch.items.some(item=>item.phase==='active')?'One book is running; the remaining items wait.':batch.items.some(item=>item.phase==='planned')?'Waiting for the shared production slot.':'Queued work is waiting for individual review or a stopped-job decision.';
  if(before!==JSON.stringify(batch))await persist(batch);
 }
 function view(batch){const value=copy(batch);value.items.sort((a,b)=>b.priority-a.priority||a.order-b.order);return {...value,estimatedRequests:value.items.reduce((sum,item)=>sum+item.estimatedRequests,0),requestsRemaining:Math.max(0,value.authorizedRequests-value.requestsUsed),counts:Object.fromEntries(['planned','active','waiting_review','attention','uncertain','paused','complete'].map(phase=>[phase,value.items.filter(item=>item.phase===phase).length])),notice:'Request caps count provider attempts, not dollars. A queue does not approve manuscripts, references or publication.'};}
 async function tickInternal(){
  if(closing||storageFault)return;
  let allJobs=await jobs.list();for(const batch of batches.values())await reconcile(batch,allJobs);
  if(jobs.activeCount?.()>0||allJobs.some(job=>job.active||active.has(job.status)))return;
  const running=[...batches.values()].filter(batch=>batch.status==='running').sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
  for(const batch of running){
   if(batch.authorizationChanged)continue;
   const candidates=batch.items.filter(item=>item.phase==='planned'||item.phase==='paused'&&item.resumeEligible).sort((a,b)=>b.priority-a.priority||a.order-b.order),item=candidates[0];
   if(!item)continue;
   if(item.jobId){
    const job=allJobs.find(value=>value.id===item.jobId);
    if(!job||job.checkpoint||job.requiresRetryConfirmation||job.status!=='paused'){item.resumeEligible=false;continue;}
    // Run/Resume batch explicitly authorizes only clean pauses caused by this batch or restart.
    item.phase='creating';await persist(batch);
    try{itemState(item,await (resumeJob?resumeJob(item.jobId,{},{batchId:batch.id,itemId:item.id}):jobs.resume(item.jobId)));}catch(error){if(error.code==='BATCH_SLOT_BUSY')item.phase='paused';else{item.phase='attention';item.error='This saved job could not resume. Review its current state on the production desk; no automatic retry was made.';item.resumeEligible=false;}}
    await persist(batch);return;
   }
   item.phase='creating';item.dispatchStartedAt=now();item.error=null;await persist(batch);
   try{
    const input={...copy(item.request),clientRequestId:item.clientRequestId};
    const job=await (dispatchJob?dispatchJob(input,{batchId:batch.id,itemId:item.id}):jobs.create(input));itemState(item,job);
   }catch(error){
    allJobs=await jobs.list();const saved=allJobs.find(job=>job.clientRequestId===item.clientRequestId);
    if(saved)itemState(item,saved);
    else if(error.code==='BATCH_SLOT_BUSY'){item.phase='planned';item.dispatchStartedAt=null;item.error=null;}
    else{item.phase='uncertain';item.error='Dispatch stopped without a matched saved job. Check the production desk and local storage; this item will not be retried automatically.';item.resumeEligible=false;}
   }
   await persist(batch);return;
  }
 }
 function schedule(){if(closing||pollMs<=0)return;timer=setTimeout(async()=>{try{await locked(tickInternal);}catch{storageFault=true;}finally{schedule();}},Math.max(100,pollMs));timer.unref?.();}
 for(const name of await readdir(directory)){
  if(!/^[0-9a-f-]{36}\.json$/i.test(name))continue;
  let batch;try{batch=JSON.parse(await readFile(path.join(directory,name),'utf8'));}catch{throw fail('A batch plan is unreadable. Restore local storage before dispatching books.');}
  if(batch.version!==1||!UUID.test(batch.id)||name!==batch.id+'.json'||!Number.isInteger(batch.revision)||batch.revision<1||!Array.isArray(batch.items)||batch.items.length<1||batch.items.length>20||!['draft','running','paused','complete'].includes(batch.status)||batch.items.some(item=>!UUID.test(item.id)||!UUID.test(item.clientRequestId)||!item.request||!['planned','creating','uncertain','active','waiting_review','attention','paused','complete'].includes(item.phase)||!Number.isInteger(item.priority)||item.priority<0||item.priority>100||!Number.isInteger(item.order)||!['draft','print'].includes(item.request.quality)||!['guided','automatic'].includes(item.request.workflow)||!['standard','polished'].includes(item.request.writingMode)||!['book','foundation'].includes(item.request.scope)||Boolean(item.request.options)===Boolean(item.request.bookId))||new Set(batch.items.map(item=>item.id)).size!==batch.items.length||new Set(batch.items.map(item=>item.clientRequestId)).size!==batch.items.length||batch.authorizedRequests!==batch.items.reduce((sum,item)=>sum+cap(item.request.requestLimit),0)||batch.authorizedRequests>1000)throw fail('A saved batch plan is invalid. Restore the batch store before dispatch.');
  if(batch.status!=='complete'){
   for(const item of batch.items)if(item.phase==='active'||item.phase==='creating'&&item.jobId)item.resumeEligible=true;
   batch.status='paused';batch.message='The server restarted. Review the saved jobs, then explicitly resume this batch.';await persist(batch);
  }
  batches.set(batch.id,batch);
 }
 schedule();
 return {
  async create(input){return locked(async()=>{healthy();if(batches.size>=BATCH_LIMITS.batches)throw fail('This workspace has reached its 50 saved batch-plan limit. Existing plans and jobs remain available.');const plan=await normalizePlan(input),date=now(),batch={version:1,id:randomUUID(),revision:1,...plan,status:'draft',requestsUsed:0,authorizationChanged:false,message:'Plan saved. No jobs start until you choose Run batch.',createdAt:date,updatedAt:date};await persist(batch);batches.set(batch.id,batch);return view(batch);});},
  async update(id,input){return locked(async()=>{healthy();const batch=lookup(id);revision(batch,input);if(batch.status==='running')throw fail('Pause the batch before editing its plan.',409);const plan=await normalizePlan(input,batch);Object.assign(batch,plan,{revision:batch.revision+1,authorizationChanged:false});await persist(batch);return view(batch);});},
  async get(id){return locked(async()=>{const batch=lookup(id);await reconcile(batch,await jobs.list());return view(batch);});},
  async list(){return locked(async()=>{const allJobs=await jobs.list();for(const batch of batches.values())await reconcile(batch,allJobs);return [...batches.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(view);});},
  async run(id,input){return locked(async()=>{healthy();const batch=lookup(id);revision(batch,input);await reconcile(batch,await jobs.list());if(batch.status==='complete')return view(batch);if(batch.authorizationChanged)throw fail('A job’s cap no longer matches this batch authorization. Review that job directly before starting more batch work.',409);batch.status='running';batch.revision++;batch.message='Batch authorized. Waiting for the shared production slot.';await persist(batch);await tickInternal();return view(batch);});},
  async pause(id,input){return locked(async()=>{const batch=lookup(id);revision(batch,input);batch.status='paused';batch.revision++;batch.message='Paused. An in-flight request finishes and is counted; no next book will start.';await persist(batch);const allJobs=await jobs.list();for(const item of batch.items){const job=allJobs.find(job=>job.id===item.jobId);if(job&&(job.active||active.has(job.status))){item.resumeEligible=true;itemState(item,await jobs.pause(job.id));}}await persist(batch);return view(batch);});},
  async tick(){return locked(tickInternal);},
  async shutdown(){closing=true;clearTimeout(timer);await tail;},
 };
}
