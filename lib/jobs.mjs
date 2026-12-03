import {mkdir,readdir,readFile,open,rename} from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {options as parseOptions} from './core.mjs';
import {validateWritingPlan,writingContentHash} from './writing-pipeline.mjs';
import {sceneCountFor} from '../public/book-length.js';
import {describeGenerationFailure} from './generation-errors.mjs';

const ACTIVE=new Set(['queued','running','pausing']);
const STATES=new Set([...ACTIVE,'paused','interrupted','failed','limit_reached','blocked','complete']);
const UUID=/^[0-9a-f-]{36}$/;
const REQUEST_ID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const copy=value=>structuredClone(value);
const now=()=>new Date().toISOString();
function failure(message,status=400,job){const e=new Error(message);e.status=status;if(job)e.job=job;return e;}
function cap(value){if(!Number.isInteger(value)||value<1||value>50)throw failure('Choose a request limit from 1 to 50. This limits requests, not dollars.');return value;}
function imageCount(book){return book?.scenes?.filter(s=>s.image).length||0;}
function completeManuscript(book){try{return book?.mode==='ai'&&Array.isArray(book.scenes)&&sceneCountFor(book)===book.scenes.length&&book.scenes.every((scene,i)=>scene?.index===i+1&&typeof scene.text==='string'&&scene.text.trim()&&typeof scene.art==='string'&&scene.art.trim());}catch{return false;}}
function view(job){return {...copy(job),workflow:job.workflow||'automatic',checkpoint:copy(job.checkpoint||null),active:ACTIVE.has(job.status),requestsRemaining:Math.max(0,job.requestLimit-job.requestsUsed)};}
function control(code){const e=new Error(code);e.code=code;return e;}
function requireActiveBook(book){if(book?.deletedAt)throw failure('This book is in Trash. Restore it from My books before continuing production.',410);}
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
// Bind approvals to creative content, not the revision increments caused by saving artwork.
function manuscriptHash(book){return digest({title:book.title,collection:book.collection,storyId:book.storyId,reference:book.reference,age:book.age,scenes:book.scenes.map(({index,text,art,source})=>({index,text,art,source})),parentNote:book.parentNote,discussion:book.discussion,storyCraft:book.storyCraft,editorial:book.editorial});}
function characterHash(book){return digest({manuscript:manuscriptHash(book),referenceFile:book.characterSheet?.file||null,characterGuide:book.characterGuide,characterBible:book.characterBible,style:book.style,age:book.age});}
function pendingApproval(job,book){
 if(job.workflow!=='guided'||!completeManuscript(book))return null;
 if(job.writingMode==='polished'&&book.writingPipeline?.stage!=='revised')return null;
 const manuscript=manuscriptHash(book),approved=job.approvals||{};
 const kind=approved.manuscript?.contentHash!==manuscript?'manuscript':book.characterSheet&&approved.characters?.contentHash!==characterHash(book)?'characters':null;
 return kind?{kind,revision:book.revision,referenceFile:book.characterSheet?.file||null}:null;
}
function awaitApproval(job,checkpoint){
 job.checkpoint=checkpoint;job.status='paused';job.stage='review_'+checkpoint.kind;job.pauseRequested=false;job.error=null;job.errorCode=null;
 job.message=checkpoint.kind==='manuscript'?'Manuscript saved. Review and approve the story before preparing the character reference.':'Character reference saved. Review and approve this exact reference before page illustrations.';
}

/** Persistent, single-process local job execution. The adapter never receives a key from job data. */
export async function createJobEngine({directory,adapter}){
 await mkdir(directory,{recursive:true});
 const jobs=new Map(),running=new Map(),releases=new Map();let stateTail=Promise.resolve(),closing=false;
 const locked=fn=>{const next=stateTail.then(fn);stateTail=next.catch(()=>{});return next;};
 async function persist(job){
  job.updatedAt=now();const target=path.join(directory,job.id+'.json'),temp=target+'.'+randomUUID()+'.tmp';
  const handle=await open(temp,'wx');try{await handle.writeFile(JSON.stringify(job,null,2));await handle.sync();}finally{await handle.close();}await rename(temp,target);
 }
 async function loadBook(id){try{return await adapter.loadBook(id);}catch(e){if(e.code==='ENOENT')return null;throw e;}}
 function release(id){const fn=releases.get(id);releases.delete(id);if(fn)fn();}
 function claim(job){if(releases.has(job.id))return;const fn=adapter.claimBook?.(job.bookId);releases.set(job.id,typeof fn==='function'?fn:()=>{});}
 function lookup(id){if(!UUID.test(id)||!jobs.has(id))throw failure('Generation job not found.',404);return jobs.get(id);}
 function progress(job,book){job.bookReady=Boolean(book);job.completedImages=imageCount(book);job.totalImages=Array.isArray(book?.scenes)?book.scenes.length:sceneCountFor(job.options);if(book)job.title=book.title;}
 function reconcile(job,book){
  progress(job,book);const step=job.activeStep;if(!step)return false;
  const proven=step.kind==='writing_plan'?job.writingPipeline?.plan?.attemptId===step.attemptId:book?.productionSteps?.some(s=>s.jobId===job.id&&s.attemptId===step.attemptId);
  const satisfied=step.kind==='manuscript'?book?.mode==='ai':step.kind==='characters'?Boolean(book?.characterSheet):step.kind==='illustration'?Boolean(book?.scenes?.find(s=>s.index===step.scene)?.image?.reference===step.referenceFile):false;
  if(!proven&&!satisfied)return false;
  const attempt=job.attempts.find(a=>a.id===step.attemptId);if(attempt){attempt.status=proven?'saved':'satisfied_by_saved_state';attempt.finishedAt=now();}
  if(step.kind==='characters'&&book.characterSheet)job.referenceFile=book.characterSheet.file;
  job.activeStep=null;job.requiresRetryConfirmation=false;job.message=book?'The saved book already contains the interrupted step. Resume to continue remaining work.':'The story plan is already saved on this job. Resume to continue the remaining work.';job.error=null;job.errorCode=null;return true;
 }
 function nextStep(job,book){
  requireActiveBook(book);
  if(job.writingMode==='polished'&&!job.writingPipeline?.plan){if(book||job.hadBook)throw control('WRITING_NOT_READY');return {kind:'writing_plan'};}
  if(!book){if(job.hadBook)throw control('BOOK_MISSING');return {kind:'manuscript'};}
  job.hadBook=true;
  if(!completeManuscript(book)||job.options&&book.scenes.length!==sceneCountFor(job.options))throw control('BOOK_NOT_READY');
  if(job.writingMode==='polished'){
   if(book.writingPipeline?.mode!=='polished')throw control('WRITING_NOT_READY');
   if(book.writingPipeline.stage!=='revised'){
    if(book.characterSheet||book.scenes.some(s=>s.image))throw control('WRITING_NOT_READY');
    return {kind:book.writingPipeline.critique?.inputHash===writingContentHash(book)?'writing_revision':'writing_critique',revision:book.revision};
   }
  }
  const checkpoint=pendingApproval(job,book);if(checkpoint)return {kind:'approval',checkpoint};
  job.checkpoint=null;
  if(job.workflow!=='guided'&&job.referenceFile&&book.characterSheet?.file!==job.referenceFile)throw control('REFERENCE_CHANGED');
  if(!book.characterSheet)return {kind:'characters',revision:book.revision};
  if(job.workflow==='guided'||!job.referenceFile)job.referenceFile=book.characterSheet.file;
  if(job.scope==='foundation')return null;
  if(book.scenes.some(s=>s.image&&s.image.reference!==job.referenceFile))throw control('REFERENCE_CHANGED');
  const missing=book.scenes.find(s=>!s.image);
  if(missing?.design?.image?.locked)throw control('ARTWORK_LOCKED:'+missing.index);
  return missing?{kind:'illustration',scene:missing.index,revision:book.revision,referenceFile:job.referenceFile}:null;
 }
 const blockedReasons={REFERENCE_CHANGED:'The character reference changed or existing pages use another reference. Review the book and restore the pinned reference before resuming.',BOOK_MISSING:'The saved book is missing. Restore it before resuming this job.',BOOK_NOT_READY:'This job needs a complete AI manuscript with the requested scene count and ordered scene numbers. Review the saved book before continuing.',WRITING_NOT_READY:'The connected writing record is missing or artwork already exists before revision. Review the saved draft; this job will not silently rewrite an illustrated book.'};
 const blockedMessage=code=>typeof code==='string'&&/^ARTWORK_LOCKED:(?:[1-9]|[12]\d|3[0-2])$/.test(code)?'Unlock scene '+code.split(':')[1]+' artwork in the page designer before continuing.':typeof code==='string'&&Object.hasOwn(blockedReasons,code)?blockedReasons[code]:'The next step could not start. Check the local API configuration and wait for other generation work to finish, then resume.';
 async function stop(job,status,message,error=null,errorCode=null){job.status=status;job.message=message;job.error=error;job.errorCode=errorCode;await persist(job);}
 async function run(id){
  const job=jobs.get(id);
  try{
   await locked(async()=>{if(closing)return;job.status=job.pauseRequested?'pausing':'running';await persist(job);});
   while(!closing){
    let book;
    const step=await locked(async()=>{
     book=await loadBook(job.bookId);
     progress(job,book);
     if(job.pauseRequested){await stop(job,'paused','Paused. The current request has finished and '+(job.bookReady?'the book is saved.':'the production progress is saved.'));return null;}
     let next;try{next=nextStep(job,book);}catch(e){await stop(job,'blocked',blockedMessage(e.code),blockedMessage(e.code));return null;}
     if(next?.kind==='approval'){awaitApproval(job,next.checkpoint);await persist(job);return null;}
     if(!next){job.stage='complete';await stop(job,'complete','Generation complete. Open the book to edit and review every page.');return null;}
     if(job.requestsUsed>=job.requestLimit){await stop(job,'limit_reached','Request limit reached. No additional AI request was sent.','Explicitly raise the request limit to continue; previous attempts still count.');return null;}
     job.stage=next.kind;job.message=({writing_plan:'Planning distinct story beats and source boundaries…',manuscript:'Writing the manuscript…',writing_critique:'Reading the complete draft for evidence and revision targets…',writing_revision:'Polishing the targeted scenes and saving the comparison…',characters:'Creating the character reference…'})[next.kind]||`Illustrating scene ${next.scene} of ${job.totalImages}…`;await persist(job);return next;
    });
    if(!step||closing)break;
    let began=false;
    try{
     await adapter.runStep({job:view(job),book:copy(book),step:copy(step),saveWritingArtifact:(stage,value,attemptId)=>locked(async()=>{
      if(stage!=='plan'||step.kind!=='writing_plan'||!began||job.activeStep?.attemptId!==attemptId)throw control('INVALID_WRITING_ARTIFACT');
      const plan=validateWritingPlan(value,parseOptions(job.options).story,sceneCountFor(job.options));
      job.writingPipeline={...job.writingPipeline,plan:{value:plan,attemptId,at:now()}};await persist(job);
     }),beginAttempt:()=>locked(async()=>{
      if(closing||job.pauseRequested)throw control('PAUSE');
      if(job.requestsUsed>=job.requestLimit)throw control('LIMIT');
      const attempt={id:randomUUID(),number:job.requestsUsed+1,kind:step.kind,scene:step.scene||null,referenceFile:step.referenceFile||null,status:'in_flight',startedAt:now()};
      job.status='running';job.requestsUsed++;job.attempts.push(attempt);job.activeStep={...copy(step),attemptId:attempt.id,startedAt:attempt.startedAt};job.requiresRetryConfirmation=true;
      await persist(job);began=true;return copy(attempt);
     })});
     if(closing)break;
     const saved=await loadBook(job.bookId);
     await locked(async()=>{
      if(!began||!reconcile(job,saved))throw control('RESULT_NOT_SAVED');
      job.hadBook=job.hadBook||Boolean(saved);job.message=({writing_plan:'Story plan saved.',manuscript:'Manuscript saved.',writing_critique:'Editorial critique and measurements saved.',writing_revision:'Targeted revision and original draft saved.',characters:'Character reference saved.'})[step.kind]||`Scene ${step.scene} saved.`;await persist(job);
     });
    }catch(e){
     if(closing)break;
     const waitForSlot=!began&&e.code==='BUSY';
     await locked(async()=>{
      if(waitForSlot){await stop(job,'queued','Waiting for a free local AI request slot. No additional request has been sent.');return;}
      if(e.code==='PAUSE'){await stop(job,'paused','Paused before the next AI request.');return;}
      if(e.code==='LIMIT'){await stop(job,'limit_reached','Request limit reached. No additional AI request was sent.');return;}
      const detail=describeGenerationFailure(e);
      if(began){const attempt=job.attempts.find(a=>a.id===job.activeStep?.attemptId);if(attempt){attempt.status='uncertain';attempt.finishedAt=now();attempt.errorCode=detail.errorCode;attempt.error=detail.error;}job.requiresRetryConfirmation=true;const review=job.bookReady?'Review the saved draft and production details before authorizing a retry.':'No book has been saved yet. Review this production brief and failure details before authorizing a retry.';await stop(job,'failed','Generation stopped. The attempted request may be billable; no automatic retry was made. '+review,detail.error,detail.errorCode);}
      else{job.requiresRetryConfirmation=false;const message=detail.errorCode==='unknown_generation_failure'?blockedMessage(e.code):detail.error;await stop(job,'blocked',message,message,detail.errorCode);}
     });if(waitForSlot){await new Promise(resolve=>setTimeout(resolve,200));continue;}break;
    }
   }
  }catch{
   // A persistence failure must never cause another billable request.
   job.status='interrupted';job.message='Job storage was interrupted. '+(job.bookReady?'Review the saved book and job details before resuming.':'Review this job and restore local storage before resuming.');job.error=job.message;job.errorCode='storage_interrupted';job.requiresRetryConfirmation=Boolean(job.activeStep);
   try{await locked(()=>persist(job));}catch{}
  }finally{release(id);}
 }
 function launch(job){if(running.has(job.id)||closing)return;const task=Promise.resolve().then(()=>run(job.id)).finally(()=>running.delete(job.id));running.set(job.id,task);}
 for(const name of await readdir(directory)){
  if(!/^[0-9a-f-]{36}\.json$/.test(name))continue;
  let job;try{job=JSON.parse(await readFile(path.join(directory,name),'utf8'));}catch{throw failure('A generation job file is unreadable. Restore the job store before starting the server.');}
  if(job.version!==1||!UUID.test(job.id)||name!==job.id+'.json'||!UUID.test(job.bookId)||!STATES.has(job.status)||!Number.isInteger(job.requestsUsed)||job.requestsUsed<0||job.requestsUsed>job.requestLimit||!Array.isArray(job.attempts))throw failure('A generation job file is invalid. Restore the job store before starting the server.');cap(job.requestLimit);
  if(job.workflow!==undefined&&!['guided','automatic'].includes(job.workflow))throw failure('A generation workflow is invalid. Restore the job store before starting the server.');
  if(job.writingMode!==undefined&&!['standard','polished'].includes(job.writingMode))throw failure('A generation writing mode is invalid. Restore the job store before starting the server.');
  if(job.options)sceneCountFor(job.options);
  if(job.writingPipeline?.plan)validateWritingPlan(job.writingPipeline.plan.value,parseOptions(job.options).story,sceneCountFor(job.options),{checkSources:false});
  if(job.clientRequestId!=null&&(!REQUEST_ID.test(job.clientRequestId)||!/^[0-9a-f]{64}$/.test(job.requestFingerprint)||[...jobs.values()].some(j=>j.clientRequestId===job.clientRequestId)))throw failure('A generation request identity is invalid. Restore the job store before starting the server.');
  if(ACTIVE.has(job.status)){job.status=job.activeStep?'interrupted':'paused';job.pauseRequested=false;job.requiresRetryConfirmation=Boolean(job.activeStep);job.message=job.activeStep?'The server stopped during a request. Its outcome is uncertain; no automatic retry was made.':'The server restarted. Resume explicitly to continue.';job.error=job.activeStep?job.message:null;await persist(job);}
  jobs.set(job.id,job);
 }
 return {
  editingJob(bookId){const job=[...jobs.values()].find(job=>job.bookId===bookId&&ACTIVE.has(job.status));return job?view(job):null;},
  async withPageEdits(bookId,action){return locked(async()=>{
   const job=[...jobs.values()].find(job=>job.bookId===bookId&&ACTIVE.has(job.status));
   if(job&&(job.stage!=='illustration'||job.completedImages<1))throw failure('The first illustration is still being prepared. You can edit completed pages as soon as it is saved.',409);
   const before=job?await loadBook(bookId):null,result=await action(job?view(job):null);
   // A deliberate edit to an already illustrated page amends this run's approved story.
   // The server independently restricts the delta to completed-page prose/composition.
   // Publication approvals remain reset; the exact revision amendment is recorded.
   if(job&&job.workflow==='guided'){
    const amended=[];
    for(const [kind,hash] of [['manuscript',manuscriptHash],['characters',characterHash]]){
     const approval=job.approvals?.[kind];
     if(approval?.contentHash===hash(before)&&hash(before)!==hash(result)){
      amended.push({kind,from:approval.contentHash,to:hash(result)});
      job.approvals[kind]={...approval,contentHash:hash(result),revision:result.revision,amendedAt:now()};
     }
    }
    if(amended.length){(job.pageEdits??=[]).push({at:now(),revision:result.revision,amended});await persist(job);}
   }
   return result;
  });},
  async create(input){return locked(async()=>{
   if(closing)throw failure('The local job service is stopping.',409);
   if(!input||typeof input!=='object'||Array.isArray(input))throw failure('Choose a production plan.');
   const requestLimit=cap(input.requestLimit),quality=input.quality||'draft',scope=input.scope||'book',workflow=input.workflow===undefined?'automatic':input.workflow,writingMode=input.writingMode??'standard';if(!['draft','print'].includes(quality)||!['book','foundation'].includes(scope)||!['guided','automatic'].includes(workflow)||!['standard','polished'].includes(writingMode))throw failure('Choose a supported quality, production scope, writing mode and workflow.');
   if(Boolean(input.bookId)===Boolean(input.options))throw failure('Provide either a saved book or new book options.');
   if(writingMode==='polished'&&input.bookId)throw failure('Connected writing is for a new book. Use explicit editorial proposals to revise an existing book.');
   if(input.clientRequestId!==undefined&&(typeof input.clientRequestId!=='string'||!REQUEST_ID.test(input.clientRequestId)))throw failure('Use a UUID for clientRequestId.');
   const clientRequestId=input.clientRequestId?.toLowerCase()||null;
   let book=null,settings=null,bookId=input.bookId;
   if(bookId){if(typeof bookId!=='string'||!UUID.test(bookId))throw failure('Invalid book ID.');}
   else{const o=parseOptions({...input.options,mode:'ai'});settings={storyId:o.story.id,title:o.title,age:o.age,style:o.style,layout:o.layout,mode:'ai',...(o.author?{author:o.author}:{}),...(o.imprint?{imprint:o.imprint}:{}),...(input.options.format?{format:o.format}:{}),...(o.storyDirection?{storyDirection:o.storyDirection}:{}),...(o.referenceStyle?{referenceStyle:o.referenceStyle}:{}),...(input.options.sceneCount!==undefined?{sceneCount:o.sceneCount}:{})};}
   // Fingerprint the original normalized request, never the reserved ID or a later raised cap.
   const requestFingerprint=createHash('sha256').update(JSON.stringify({bookId:bookId||null,options:settings,quality,scope,requestLimit,...(workflow==='guided'?{workflow}:{}),...(writingMode==='polished'?{writingMode}:{})})).digest('hex');
   if(clientRequestId){const prior=[...jobs.values()].find(j=>j.clientRequestId===clientRequestId);if(prior){if(prior.requestFingerprint!==requestFingerprint)throw failure('This request ID was already used for a different production plan. Reconcile the original job before starting another.',409,view(prior));requireActiveBook(await loadBook(prior.bookId));return view(prior);}}
   if(bookId){book=await loadBook(bookId);requireActiveBook(book);if(!book)throw failure('Book not found.',404);if(!completeManuscript(book))throw failure('Generate a complete AI manuscript before creating an illustration job.');}
   else bookId=randomUUID();
   const existing=[...jobs.values()].find(j=>j.bookId===bookId&&j.status!=='complete');if(existing)throw failure('This book already has an unfinished job. Resume that job so its request count is preserved.',409,view(existing));
   const date=now(),job={version:1,id:randomUUID(),clientRequestId,requestFingerprint,bookId,title:book?.title||settings.title,status:'queued',stage:book?'characters':'manuscript',message:'Generation queued on this local server.',quality,scope,workflow,checkpoint:null,approvals:{},requestLimit,requestsUsed:0,completedImages:imageCount(book),totalImages:sceneCountFor(book||settings),referenceFile:book?.characterSheet?.file||null,hadBook:Boolean(book),bookReady:Boolean(book),options:settings,createdAt:date,updatedAt:date,pauseRequested:false,requiresRetryConfirmation:false,activeStep:null,attempts:[],limitChanges:[],error:null};
   if(writingMode==='polished'){job.writingMode=writingMode;job.writingPipeline={};job.stage='writing_plan';}
   claim(job);try{await persist(job);jobs.set(job.id,job);launch(job);return view(job);}catch(e){release(job.id);throw e;}
  });},
  async get(id){return locked(async()=>{const job=lookup(id);if(!ACTIVE.has(job.status)){const book=await loadBook(job.bookId);if(book?.deletedAt)return {...view(job),bookTrashed:true};const before=JSON.stringify(job),previousCheckpoint=job.checkpoint;reconcile(job,book);if(job.workflow==='guided'&&job.status!=='complete'){
    job.checkpoint=pendingApproval(job,book);
    if(job.checkpoint&&!job.requiresRetryConfirmation)awaitApproval(job,job.checkpoint);
    else if(previousCheckpoint&&!job.requiresRetryConfirmation){try{const next=nextStep(job,book);job.stage=next?.kind||'complete';job.status=next?'paused':'complete';job.error=null;job.message=next?'The saved content matches the previous approvals. Resume when ready to continue.':'All requested work is already saved. Open the book to edit and review.';}catch(e){job.status='blocked';job.error=job.message=blockedMessage(e.code);}}
   }if(before!==JSON.stringify(job))await persist(job);}return view(job);});},
  async list(){const ids=[...jobs.values()].sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(j=>j.id);return (await Promise.all(ids.map(id=>this.get(id)))).filter(job=>!job.bookTrashed);},
  async pause(id){return locked(async()=>{const job=lookup(id);if(ACTIVE.has(job.status)){job.pauseRequested=true;job.status='pausing';job.message='Pausing after the current request is saved. The current request may still be billable.';await persist(job);}return view(job);});},
  async resume(id,input={}){return locked(async()=>{
   const job=lookup(id);if(ACTIVE.has(job.status)||running.has(id))throw failure('This job is already running or finishing its current request.',409,view(job));
   const book=await loadBook(job.bookId);requireActiveBook(book);if(job.status==='complete')return view(job);
   if(!input||typeof input!=='object'||Array.isArray(input))throw failure('Choose a saved approval or resume action.');
   const limit=input.requestLimit===undefined?job.requestLimit:cap(input.requestLimit);if(limit<job.requestLimit)throw failure('A job limit cannot be lowered on resume. Previous attempts always count.');
   reconcile(job,book);
   if(input.approval!==undefined){
    const checkpoint=pendingApproval(job,book),approval=input.approval;
    if(!checkpoint||!approval||typeof approval!=='object'||Array.isArray(approval)||approval.kind!==checkpoint.kind||approval.revision!==checkpoint.revision||approval.referenceFile!==checkpoint.referenceFile){job.checkpoint=checkpoint;if(checkpoint&&!job.requiresRetryConfirmation)awaitApproval(job,checkpoint);await persist(job);throw failure('The saved manuscript or character reference changed. Review the latest checkpoint before approving it.',409,view(job));}
   }
   if(job.requiresRetryConfirmation&&input.confirmRetry!==true){await persist(job);throw failure('The previous request may have been charged. '+(job.bookReady?'Review the saved book and job details':'Review this production brief and failure details')+' and explicitly authorize retrying the unresolved step.',409,view(job));}
   if(input.approval){const kind=input.approval.kind;(job.approvals??={})[kind]={revision:book.revision,referenceFile:book.characterSheet?.file||null,contentHash:kind==='manuscript'?manuscriptHash(book):characterHash(book),approvedAt:now()};job.checkpoint=null;}
   let next;try{next=nextStep(job,book);}catch(e){await stop(job,'blocked',blockedMessage(e.code),blockedMessage(e.code));return view(job);}
   if(limit!==job.requestLimit){job.limitChanges.push({at:now(),from:job.requestLimit,to:limit});job.requestLimit=limit;}
   if(next?.kind==='approval'){awaitApproval(job,next.checkpoint);await persist(job);return view(job);}
   if(!next){job.activeStep=null;job.requiresRetryConfirmation=false;job.stage='complete';await stop(job,'complete','All requested work is already saved. Open the book to edit and review.');return view(job);}
   if(job.requestsUsed>=job.requestLimit){await stop(job,'limit_reached','Request limit reached. No additional AI request was sent.','Explicitly raise the request limit to continue; previous attempts still count.');return view(job);}
   claim(job);try{
    if(job.activeStep){const attempt=job.attempts.find(a=>a.id===job.activeStep.attemptId);if(attempt)attempt.retryAuthorizedAt=now();}
    job.activeStep=null;job.requiresRetryConfirmation=false;job.pauseRequested=false;job.error=null;job.errorCode=null;job.status='queued';job.message=job.bookReady?'Resuming from the latest saved book.':'Resuming from the latest saved production step.';await persist(job);launch(job);return view(job);
   }catch(e){release(id);throw e;}
  });},
  activeCount(){return [...jobs.values()].filter(j=>ACTIVE.has(j.status)).length;},
  async waitForIdle(id){if(id)await running.get(id);else await Promise.all([...running.values()]);},
  async shutdown({wait=true}={}){closing=true;if(wait)await Promise.all([...running.values()]);},
 };
}
