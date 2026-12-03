import {canRebaseArtwork,assertCompletedPageEdits} from './lib/concurrent-editing.mjs';
import {AsyncLocalStorage} from 'node:async_hooks';
import {createProductionBatchStore} from './lib/production-batches.mjs';
import {createPublishingRecordsStore} from './lib/publishing-records.mjs';
import {openPublishingLedger} from './lib/publishing-ledger.mjs';
import {setProviderObserver} from './lib/openai.mjs';
import {stampCharacterAsset,stampSceneAsset,appendChangeRecord,dependencyReport} from './lib/change-tracking.mjs';
import {ensureStyleReference,styleReferenceBuffer,referenceStylePreview} from './lib/reference-style-assets.mjs';
import {normalizeReferenceStyle} from './public/reference-styles.js';
import {generateWritingPlan,generateWritingCritique,generateWritingRevision} from './lib/openai.mjs';
import {createWritingDraftRecord,recordWritingCritique,applyWritingRevision} from './lib/writing-pipeline.mjs';
import http from 'node:http';
import {readFile,writeFile,mkdir,rename,readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {catalog,collections} from './lib/catalog.mjs';
import {options,makeBook,preflight,styles,layoutForSave} from './lib/core.mjs';
import {generateManuscript,generateIllustration,generateCharacterSheet,editArtwork,suggestText,checkContinuity,reviewManuscript} from './lib/openai.mjs';
import {validateTakeRequest,createTake,summarizeTakes,applyTake} from './lib/takes.mjs';
import {getKey} from './lib/credentials.mjs';
import {validateDesign} from './lib/design.mjs';
import {createJobEngine} from './lib/jobs.mjs';
import {createRevisionStore,restoreBookRevision} from './lib/revisions.mjs';
import {createResourceStore} from './lib/studio-resources.mjs';
import {restoreProjectPackage} from './lib/project-packages.mjs';
import {inspectProjectUpload} from './lib/project-upload.mjs';
import {createProofRecord,summarizeProofRecords,createProofIssue,updateProofIssue} from './lib/proof-records.mjs';
import {validateEditorial} from './lib/editorial.mjs';
import {coverForSave} from './lib/cover-design.mjs';
import {supplementsForSave,sceneSourcesForSave} from './lib/supplements.mjs';
import {coverPlan} from './public/cover-model.js';
import {reviewPackage,reviewSheet} from './public/review-package.js';
import {decodeReferenceUpload} from './lib/reference-upload.mjs';
import {createRightsRecord,summarizeRightsRecords} from './lib/rights-records.mjs';
import {createWorkspaceBackupStore} from './lib/workspace-backups.mjs';
const run=promisify(execFile),root=path.dirname(fileURLToPath(import.meta.url));
const workspace=path.resolve(root,'../..'),data=path.resolve(process.env.SHUMI_DATA_DIR||path.join(workspace,'work/book-studio')),library=path.join(data,'library'),assets=path.join(data,'assets');
const port=Number(process.env.PORT||4317),envPath=process.env.SHUMI_ENV_FILE||path.join(workspace,'.env.local');
await Promise.all([mkdir(library,{recursive:true}),mkdir(assets,{recursive:true})]);
const revisions=await createRevisionStore({directory:path.join(data,'revisions')}),resources=await createResourceStore({directory:path.join(data,'resources'),assets});
const backups=await createWorkspaceBackupStore({dataDir:data,excludeFiles:[envPath]});
const publishing=await createPublishingRecordsStore({directory:path.join(data,'publishing'),loadBook:load});
const ledger=await openPublishingLedger({directory:path.join(data,'accounting')});
const providerContext=new AsyncLocalStorage();
setProviderObserver({before:async event=>{const context=providerContext.getStore()||{},row=await ledger.startRequest({...event,bookId:context.bookId,jobId:context.jobId});try{await context.onProviderAdmitted?.();}catch(error){await ledger.finishRequest(row.id,{status:'failed',errorCode:'local_not_sent'}).catch(()=>{});throw error;}return row.id;},after:(id,event)=>ledger.finishRequest(id,event),error:(id,event)=>ledger.finishRequest(id,event)});
const backupSettingsPath=path.join(data,'workspace-settings.json');
let backupSettings={enabled:false,intervalHours:24,lastBackupAt:null,lastError:null};
try{const saved=JSON.parse(await readFile(backupSettingsPath,'utf8'));backupSettings={...backupSettings,...saved,enabled:saved.enabled===true,intervalHours:[6,24,168].includes(saved.intervalHours)?saved.intervalHours:24};}catch(error){if(error.code!=='ENOENT')backupSettings.lastError='The backup schedule could not be loaded. Please save it again.';}
async function saveBackupSettings(){const temp=backupSettingsPath+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(backupSettings,null,2));await rename(temp,backupSettingsPath);}
const idPattern=/^[0-9a-f-]{36}$/,locks=new Set(); let textBusy=false,imageJobs=0,importBusy=false,activeWorkspaceWrites=0;
async function loadRaw(id){if(!idPattern.test(id))throw new Error('Invalid book ID.');return JSON.parse(await readFile(path.join(library,id+'.json'),'utf8'));}
async function load(id){const book=await loadRaw(id);if(book.deletedAt)throw Object.assign(new Error('This book is in Trash. Restore it from My books before opening or editing.'),{status:410});return book;}
async function save(book){
 if(!idPattern.test(book.id))throw new Error('Invalid book ID.');
 let previous;try{previous=await loadRaw(book.id);}catch(e){if(e.code!=='ENOENT')throw e;}
 if(previous){if(book.revision!==previous.revision+1)throw Object.assign(new Error('The book changed. Reopen it before saving.'),{status:409});await revisions.snapshot(previous);Object.assign(book,appendChangeRecord(previous,book,{reason:book.history?.at(-1)?.action}));}
 const file=path.join(library,book.id+'.json'),tmp=file+'.'+randomUUID()+'.tmp';await writeFile(tmp,JSON.stringify(book,null,2));await rename(tmp,file);
}
async function withBookLock(id,action){if(backups.busy)throw Object.assign(new Error('Workspace backup is running. Your editing draft stays available; try saving again when it finishes.'),{status:409});if(locks.has(id))throw Object.assign(new Error('This book has an operation in progress.'),{status:409});locks.add(id);try{return await action();}finally{locks.delete(id);}}
const bookCommits=new Map();
async function withBookCommit(id,action){const pending=(bookCommits.get(id)||Promise.resolve()).catch(()=>{}).then(action);bookCommits.set(id,pending);try{return await pending;}finally{if(bookCommits.get(id)===pending)bookCommits.delete(id);}}
function productionEditing(id){const job=jobs.editingJob(id);return job?{jobId:job.id,active:true,canEdit:job.stage==='illustration'&&job.completedImages>0,completedImages:job.completedImages,totalImages:job.totalImages,scene:job.activeStep?.scene??null}:null;}
function currentRevision(book,revision){if(!Number.isInteger(revision)||book.revision!==revision)throw Object.assign(new Error('The book changed. Reopen it before continuing.'),{status:409});}
const json=(res,code,obj)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj));};
async function body(req,limit=262144){let n=0,parts=[];for await(const b of req){n+=b.length;if(n>limit)throw new Error('Request is too large.');parts.push(b);}return JSON.parse(Buffer.concat(parts).toString()||'{}');}
async function proofRecords(id){try{return JSON.parse(await readFile(path.join(data,'proofs',id+'.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return [];throw e;}}
async function writeProofRecords(id,records){const dir=path.join(data,'proofs');await mkdir(dir,{recursive:true});const target=path.join(dir,id+'.json'),temp=target+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(records,null,2),{flag:'wx'});await rename(temp,target);}
async function readSidecar(kind,id){try{return JSON.parse(await readFile(path.join(data,kind,id+'.json'),'utf8'));}catch(error){if(error.code==='ENOENT')return [];throw error;}}
async function writeSidecar(kind,id,value){const directory=path.join(data,kind);await mkdir(directory,{recursive:true});const target=path.join(directory,id+'.json'),temp=target+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(value,null,2),{flag:'wx'});await rename(temp,target);}
async function proofSummary(book){const [records,issues,imported,rights]=await Promise.all([proofRecords(book.id),readSidecar('issues',book.id),readSidecar('imported-reviews',book.id),readSidecar('rights',book.id)]);return summarizeProofRecords(book,records,issues,imported,rights);}
async function exportBook(book,type,print=false){const job=path.join(data,'exports',book.id+'-r'+book.revision+'-'+randomUUID());await mkdir(job,{recursive:true});const input=path.join(job,'book.json'),context=reviewPackage(book,await proofSummary(book));await Promise.all([writeFile(input,JSON.stringify(book)),writeFile(path.join(job,'review-records.json'),JSON.stringify(context,null,2)),writeFile(path.join(job,'review-sheet.txt'),reviewSheet(context)),writeFile(path.join(job,'cover-plan.json'),JSON.stringify(coverPlan(book),null,2))]);const result=await run(process.env.PYTHON||'python',[path.join(root,'export_book.py'),input,job,assets,...(print?['print']:[])],{timeout:120000,maxBuffer:1024*1024,windowsHide:true});const info=JSON.parse(result.stdout.trim());if(info.blocked)throw new Error(info.error);return readFile(path.join(job,type==='pdf'?'draft-interior.pdf':print?'print-package.zip':'review-package.zip'));}
function recordProduction(book,job,attempt){
 (book.productionSteps??=[]).push({jobId:job.id,attemptId:attempt.id,kind:attempt.kind,scene:attempt.scene,referenceFile:attempt.referenceFile,at:new Date().toISOString()});
}
async function generateReferenceFor(book,key,record){
 const result=await generateCharacterSheet(book,key,await styleReferenceBuffer(book,assets)),name=book.id+'-characters-'+randomUUID()+'.png';await writeFile(path.join(assets,name),result.buffer);
 if(book.characterSheet)(book.characterHistory??=[]).push(book.characterSheet);
 book.characterSheet={file:name,url:'/assets/'+name,...(book.referenceStyle?{styleReference:book.styleReference?.file}:{}),width:result.buffer.readUInt32BE(16),height:result.buffer.readUInt32BE(20),model:result.model,prompt:result.prompt,usage:result.usage,createdAt:new Date().toISOString()};
 book.characterSheet=stampCharacterAsset(book,book.characterSheet,{operation:'generated'});
 book.revision++;book.updatedAt=new Date().toISOString();book.provenance.images='AI-generated artwork';book.checks={editorial:false,tradition:false,rights:false,metadata:false};book.history.push({at:book.updatedAt,action:'Character reference sheet generated'});if(record)recordProduction(book,record.job,record.attempt);await save(book);return book;
}
function ensureArtworkEditable(scene){if(scene?.design?.image?.locked){const e=new Error('Unlock scene '+scene.index+' artwork in the page designer before continuing.');e.status=409;e.code='ARTWORK_LOCKED:'+scene.index;throw e;}}
async function generateSceneFor(book,scene,key,quality,record){
 ensureArtworkEditable(scene);
 if(!book.characterSheet)throw new Error('Generate the character reference sheet first.');
 const result=await generateIllustration(book,scene,key,await readFile(path.join(assets,book.characterSheet.file)),quality,await styleReferenceBuffer(book,assets)),name=book.id+'-'+scene.index+'-'+randomUUID()+'.png';await writeFile(path.join(assets,name),result.buffer);
 const image=stampSceneAsset(book,scene.index,{file:name,url:'/assets/'+name,width:result.buffer.readUInt32BE(16),height:result.buffer.readUInt32BE(20),reference:book.characterSheet.file,...(book.referenceStyle?{styleReference:book.styleReference?.file}:{}),model:result.model,quality,prompt:result.prompt,usage:result.usage,createdAt:new Date().toISOString()},{operation:'generated'});
 return withBookCommit(book.id,async()=>{
  // The provider used the request snapshot; commit only its asset onto the latest book.
  // Dependency stamps deliberately retain that snapshot if adjacent prose was edited.
  const latest=record?await load(book.id):book,target=latest.scenes.find(s=>s.index===scene.index);
  if(!target||latest.characterSheet?.file!==book.characterSheet.file||(record&&target.image))throw new Error('The illustration target changed before it could be saved.');
  if(target.image)(target.imageHistory??=[]).push(target.image);
  target.image=image;latest.provenance.images='AI-generated artwork';latest.checks={editorial:false,tradition:false,rights:false,metadata:false};latest.revision++;latest.updatedAt=new Date().toISOString();latest.history.push({at:latest.updatedAt,action:`Scene ${scene.index} illustration generated`});if(record)recordProduction(latest,record.job,record.attempt);await save(latest);return latest;
 });
}
const jobs=await createJobEngine({directory:path.join(data,'jobs'),adapter:{
 loadBook:loadRaw,
 claimBook(id){if(backups.busy||locks.has(id)){const e=new Error(backups.busy?'A workspace backup is running. Try again when it finishes.':'This book has another operation in progress.');e.status=409;throw e;}locks.add(id);return()=>locks.delete(id);},
 async runStep(context){return providerContext.run({bookId:context.job.bookId,jobId:context.job.id},async()=>{const {job,step,beginAttempt,saveWritingArtifact}=context;let {book}=context;
  const textStep=['writing_plan','manuscript','writing_critique','writing_revision'].includes(step.kind),creating=['writing_plan','manuscript'].includes(step.kind);
  if(textStep?textBusy:imageJobs>=2){const e=new Error('Another generation is using the local provider slot.');e.code='BUSY';throw e;}
  if(textStep)textBusy=true;else imageJobs++;
  try{
   const key=await getKey(envPath);if(!key){const e=new Error('Configure the local API key first.');e.code='MISSING_KEY';throw e;}
   if(!creating){const latest=await load(job.bookId);if(latest.revision!==step.revision||latest.characterSheet?.file!==book.characterSheet?.file){const e=new Error('The saved book changed.');e.code=step.kind==='illustration'&&latest.characterSheet?.file===book.characterSheet?.file?'BUSY':'BOOK_CHANGED';throw e;}book=latest;}
   if(step.kind==='illustration')ensureArtworkEditable(book.scenes.find(s=>s.index===step.scene));
   let attempt;providerContext.getStore().onProviderAdmitted=async()=>{attempt??=await beginAttempt();};
   if(step.kind==='writing_plan'){await saveWritingArtifact('plan',await generateWritingPlan(options(job.options),key),attempt.id);return;}
   if(step.kind==='manuscript'){const o=options(job.options),plan=job.writingPipeline?.plan?.value,generated=await generateManuscript({...o,...(plan?{writingPlan:plan}:{})},key),created=makeBook(o,generated);created.id=job.bookId;created.generation={model:generated.model,usage:generated.usage,...(generated.promptPolicy?{promptPolicy:generated.promptPolicy}:{})};if(plan)created.writingPipeline=createWritingDraftRecord(plan,generated);recordProduction(created,job,attempt);await ensureStyleReference(created,{root,assets});await save(created);return;}
   if(step.kind==='writing_critique'||step.kind==='writing_revision'){
    if(step.kind==='writing_critique')book.writingPipeline=recordWritingCritique(book,await generateWritingCritique(book,key));
    else book=applyWritingRevision(book,await generateWritingRevision(book,key));
    book.revision++;book.updatedAt=new Date().toISOString();book.checks={editorial:false,tradition:false,rights:false,metadata:false};book.history.push({at:book.updatedAt,action:step.kind==='writing_critique'?'Connected manuscript critique saved':'Targeted manuscript revision applied before illustration'});recordProduction(book,job,attempt);await save(book);return;
   }
   if(step.kind==='characters'){await generateReferenceFor(book,key,{job,get attempt(){return attempt;}});return;}
   const scene=book.scenes.find(s=>s.index===step.scene);if(!scene||scene.image||book.characterSheet?.file!==step.referenceFile)throw new Error('The planned illustration changed.');
   await generateSceneFor(book,scene,key,job.quality,{job,get attempt(){return attempt;}});
  }finally{if(textStep)textBusy=false;else imageJobs--;}
 });}
}});
let dispatchTail=Promise.resolve();
function dispatchProduction(action,input,jobId){
 const pending=dispatchTail.then(async()=>{
  const known=action==='create'&&input.clientRequestId?(await jobs.list()).find(job=>job.clientRequestId===String(input.clientRequestId).toLowerCase()):null;
  if(known)return jobs.create(input);
  if(backups.busy||jobs.activeCount()||textBusy||imageJobs||importBusy)throw Object.assign(new Error('Another production operation is active. Wait for it to finish or pause it first.'),{status:409,code:'BATCH_SLOT_BUSY'});
  return action==='create'?jobs.create(input):jobs.resume(jobId,input);
 });dispatchTail=pending.catch(()=>{});return pending;
}
const batches=await createProductionBatchStore({directory:path.join(data,'production-batches'),pollMs:0,jobs,loadBook:load,dispatchJob:input=>dispatchProduction('create',input),resumeJob:(id,input)=>dispatchProduction('resume',input,id)});
let batchTickBusy=false;
const batchTimer=setInterval(async()=>{if(backups.busy||activeWorkspaceWrites||batchTickBusy)return;batchTickBusy=true;activeWorkspaceWrites++;try{await batches.tick();}catch{/* Queue persistence failures never start an automatic retry. */}finally{activeWorkspaceWrites--;batchTickBusy=false;}},1000);batchTimer.unref();
async function ensureManualPageArtApproved(bookId){
 // Read fresh checkpoint state while the caller holds the book lock. Manual art requests
 // must not bypass the same guided foundation review that guards durable production.
 const pending=(await jobs.list()).find(job=>job.bookId===bookId&&job.workflow==='guided'&&job.status!=='complete'&&job.checkpoint);
 if(pending)throw Object.assign(new Error('Review and approve '+(pending.checkpoint.kind==='manuscript'?'the story':'the character reference')+' on the Production desk before creating or editing page artwork.'),{status:409});
}
async function backUpWorkspace(reason='manual'){
 if(activeWorkspaceWrites||locks.size||textBusy||imageJobs||importBusy||jobs.activeCount())throw Object.assign(new Error('Wait for active production or saving to finish before backing up.'),{status:409});
 const result=await backups.create({reason});backupSettings.lastBackupAt=result.createdAt;backupSettings.lastError=null;await saveBackupSettings();return result;
}
let backupRetryAfter=0;
const backupTimer=setInterval(async()=>{
 if(Date.now()<backupRetryAfter||activeWorkspaceWrites||!backupSettings.enabled||backups.busy||locks.size||textBusy||imageJobs||importBusy||jobs.activeCount())return;
 if(backupSettings.lastBackupAt&&Date.now()-Date.parse(backupSettings.lastBackupAt)<backupSettings.intervalHours*3600000)return;
 try{await backUpWorkspace('scheduled');backupRetryAfter=0;}catch{backupRetryAfter=Date.now()+3600000;backupSettings.lastError='The scheduled backup did not finish. Try a manual backup when your workspace is idle.';await saveBackupSettings().catch(()=>{});}
},60000);backupTimer.unref();
const server=http.createServer(async(req,res)=>{
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'");
 const allowedHosts=[`127.0.0.1:${port}`,`localhost:${port}`];
 if(!allowedHosts.includes(req.headers.host)){json(res,403,{error:'Local access only.'});return;}
 if(req.headers.origin&&!allowedHosts.some(h=>req.headers.origin===`http://${h}`)){json(res,403,{error:'Cross-origin access is disabled.'});return;}
 if(req.headers['sec-fetch-site']==='cross-site'){json(res,403,{error:'Cross-site access is disabled.'});return;}
 let url;try{url=new URL(req.url,'http://127.0.0.1');}catch{json(res,400,{error:'Invalid URL.'});return;}
 const parts=url.pathname.split('/').filter(Boolean);
 const trackedWrite=parts[0]==='api'&&parts[1]!=='workspace'&&(['POST','PATCH','DELETE','PUT'].includes(req.method)||parts[1]==='batches');if(trackedWrite)activeWorkspaceWrites++;
 providerContext.enterWith({...(parts[1]==='books'&&idPattern.test(parts[2]||'')?{bookId:parts[2]}:{})});
 try{
  if(backups.busy&&trackedWrite)throw Object.assign(new Error('A workspace backup operation is running. Try again when it finishes.'),{status:409});
  if(parts[0]==='api'&&parts[1]==='workspace'){
   if(parts.length===3&&parts[2]==='backups'&&req.method==='GET'){json(res,200,{settings:backupSettings,backups:await backups.list(),busy:backups.busy});return;}
   if(parts.length===3&&parts[2]==='backups'&&req.method==='POST'){await body(req);json(res,201,await backUpWorkspace());return;}
   if(parts.length===3&&parts[2]==='backup-settings'&&req.method==='PATCH'){const input=await body(req);if(typeof input.enabled!=='boolean'||![6,24,168].includes(input.intervalHours))throw new Error('Choose a supported backup schedule.');backupSettings.enabled=input.enabled;backupSettings.intervalHours=input.intervalHours;await saveBackupSettings();json(res,200,backupSettings);return;}
   if(parts.length===5&&parts[2]==='backups'&&req.method==='POST'&&['verify','restore-copy'].includes(parts[4])){await body(req);json(res,200,parts[4]==='verify'?await backups.verify(parts[3]):await backups.restoreCopy(parts[3]));return;}
   json(res,404,{error:'Workspace action not found.'});return;
  }
  if(req.method==='GET'&&/^\/api\/reference-styles\/[a-z-]+\/preview$/.test(url.pathname)){const bytes=await referenceStylePreview(root,url.pathname.split('/')[3]);res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'private, max-age=3600'});res.end(bytes);return;}
  if(req.method==='GET'&&url.pathname==='/api/health'){json(res,200,{status:'ok',testMode:process.env.SHUMI_TEST_MODE==='1',aiConfigured:Boolean(await getKey(envPath)),textModel:'gpt-4.1-mini',imageModel:'gpt-image-2',localOnly:true,durableJobs:true,resources:true,revisions:true,projectImport:true,bookManagement:true,workspaceBackups:true,productionBatches:true,publishingRecords:true,publishingLedger:true,proofRecords:true,activeOperations:{books:locks.size,images:imageJobs,manuscripts:Number(textBusy),imports:Number(importBusy)}});return;}
  if(req.method==='POST'&&parts[0]==='api'&&parts[1]==='import'&&parts.length===3&&['inspect','project'].includes(parts[2])){
   if(importBusy)throw Object.assign(new Error('Another project import is in progress. Wait for it to finish.'),{status:409});importBusy=true;
   try{const inspected=await inspectProjectUpload(req);if(parts[2]==='inspect'){json(res,200,inspected.summary);return;}
   const restored=restoreProjectPackage(inspected);await withBookLock(restored.book.id,async()=>{for(const [name,bytes] of restored.assets)await writeFile(path.join(assets,name),bytes,{flag:'wx'});if(restored.importedContexts?.length)await writeSidecar('imported-reviews',restored.book.id,restored.importedContexts);await save(restored.book);});json(res,201,{book:{...restored.book,preflight:preflight(restored.book)},summary:restored.summary});return;}finally{importBusy=false;}
  }
  if(parts[0]==='api'&&parts[1]==='resources'){
   if(req.method==='GET'&&parts.length===2){json(res,200,await resources.list());return;}
   if(req.method==='GET'&&parts.length===3){json(res,200,await resources.details(parts[2]));return;}
   if(req.method==='POST'&&parts.length===3&&parts[2]==='styles'){json(res,201,await resources.createStyle(await body(req)));return;}
   if(req.method==='GET'&&parts.length===4&&parts[3]==='reference.png'){const bytes=await resources.reference(parts[2]);res.writeHead(200,{'Content-Type':'image/png','Cache-Control':'no-store'});res.end(bytes);return;}
   if(req.method==='POST'&&parts.length===3&&['casts','templates'].includes(parts[2])){
    const input=await body(req);if(!idPattern.test(input.bookId||''))throw new Error('Choose a saved book.');
    const result=await withBookLock(input.bookId,async()=>{const book=await load(input.bookId);currentRevision(book,input.revision);return resources.create(parts[2]==='casts'?'cast':'template',book,input.name);});json(res,201,result);return;
   }
   json(res,404,{error:'Resource route not found.'});return;
  }
  if(parts[0]==='api'&&parts[1]==='batches'){
   if(parts.length===2&&req.method==='GET'){json(res,200,await batches.list());return;}
   if(parts.length===2&&req.method==='POST'){json(res,201,await batches.create(await body(req)));return;}
   if(parts.length===3&&req.method==='GET'){json(res,200,await batches.get(parts[2]));return;}
   if(parts.length===3&&req.method==='PATCH'){json(res,200,await batches.update(parts[2],await body(req)));return;}
   if(parts.length===4&&req.method==='POST'&&['run','pause'].includes(parts[3])){json(res,200,await batches[parts[3]](parts[2],await body(req)));return;}
   json(res,404,{error:'Batch action not found.'});return;
  }
  if(parts[0]==='api'&&parts[1]==='publishing'){
   if(parts[2]==='series'&&parts.length===3&&req.method==='GET'){json(res,200,await publishing.listSeries());return;}
   if(parts[2]==='series'&&parts.length===3&&req.method==='POST'){json(res,201,await publishing.saveSeries(await body(req)));return;}
   if(parts[2]==='series'&&parts.length===4&&req.method==='GET'){json(res,200,await publishing.getSeries(parts[3]));return;}
   if(parts[2]==='releases'&&parts.length===4&&req.method==='GET'){json(res,200,await publishing.getRelease(parts[3]));return;}
   if(parts[2]==='releases'&&parts.length===5&&parts[4]==='transitions'&&req.method==='POST'){
    const input=await body(req),release=await publishing.getRelease(parts[3]);json(res,200,await withBookLock(release.bookId,()=>publishing.transitionRelease(parts[3],input)));return;
   }
   json(res,404,{error:'Publishing record not found.'});return;
  }
  if(parts[0]==='api'&&parts[1]==='ledger.csv'&&req.method==='GET'){res.writeHead(200,{'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="shumi-publishing-ledger.csv"','Cache-Control':'no-store'});res.end(await ledger.csv({bookId:url.searchParams.get('bookId')||undefined}));return;}
  if(parts[0]==='api'&&parts[1]==='ledger'){
   if(parts.length===2&&req.method==='GET'){json(res,200,await ledger.snapshot({bookId:url.searchParams.get('bookId')||undefined}));return;}
   if(parts.length===3&&parts[2]==='settings'&&req.method==='PATCH'){json(res,200,await ledger.updateSettings(await body(req)));return;}
   if(parts.length===3&&parts[2]==='entries'&&req.method==='POST'){json(res,201,await ledger.addEntry(await body(req)));return;}
   if(parts.length===5&&parts[2]==='requests'&&parts[4]==='reconcile'&&req.method==='POST'){json(res,200,await ledger.reconcileRequest(parts[3],await body(req)));return;}
   json(res,404,{error:'Ledger action not found.'});return;
  }
  if(parts[0]==='api'&&parts[1]==='jobs'){
   if(parts.length===2&&req.method==='GET'){json(res,200,await jobs.list());return;}
   if(parts.length===2&&req.method==='POST'){json(res,202,await dispatchProduction('create',await body(req)));return;}
   if(parts.length===3&&req.method==='GET'){json(res,200,await jobs.get(parts[2]));return;}
   if(parts.length===4&&req.method==='POST'&&parts[3]==='pause'){await body(req);json(res,200,await jobs.pause(parts[2]));return;}
   if(parts.length===4&&req.method==='POST'&&parts[3]==='resume'){json(res,200,await dispatchProduction('resume',await body(req),parts[2]));return;}
   json(res,404,{error:'Generation job route not found.'});return;
  }
  if(req.method==='GET'&&url.pathname==='/api/catalog'){json(res,200,{catalog,collections,styles});return;}
  if(req.method==='GET'&&url.pathname==='/api/books'){
   const status=url.searchParams.get('status')||'active';if(!['active','trash'].includes(status))throw new Error('Choose active books or Trash.');
   const files=(await readdir(library)).filter(f=>/^[0-9a-f-]{36}\.json$/.test(f));
   const books=await Promise.all(files.map(async f=>JSON.parse(await readFile(path.join(library,f),'utf8'))));
   json(res,200,books.filter(b=>Boolean(b.deletedAt)===(status==='trash')).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).map(b=>({...b,preflight:preflight(b)})));return;
  }
  if(req.method==='POST'&&url.pathname==='/api/books'){
   if(textBusy){json(res,409,{error:'A manuscript is already generating. Wait for it to finish.'});return;}
   const o=options(await body(req));if(textBusy){json(res,409,{error:'A manuscript is already generating. Wait for it to finish.'});return;}textBusy=true;
   try{const generated=o.mode==='ai'?await generateManuscript(o,await getKey(envPath)):null;const book=makeBook(o,generated);if(generated)book.generation={model:generated.model,usage:generated.usage,...(generated.promptPolicy?{promptPolicy:generated.promptPolicy}:{})};await ensureStyleReference(book,{root,assets});await save(book);json(res,201,{...book,preflight:preflight(book)});}finally{textBusy=false;}return;
  }
  if(parts[0]==='api'&&parts[1]==='books'&&idPattern.test(parts[2]||'')){
   const id=parts[2];
   if(parts.length===4&&['editions','releases'].includes(parts[3])){
    if(req.method==='GET'){json(res,200,parts[3]==='editions'?await publishing.listEditions(id):await publishing.listReleases(id));return;}
    if(req.method==='POST'){const input=await body(req);json(res,201,await withBookLock(id,()=>parts[3]==='editions'?publishing.saveEdition(id,input):publishing.createRelease(id,input)));return;}
   }

   if(req.method==='GET'&&parts.length===4&&parts[3]==='dependencies'){json(res,200,dependencyReport(await load(id)));return;}
   if((req.method==='DELETE'&&parts.length===3)||(req.method==='POST'&&parts.length===4&&['rename','restore'].includes(parts[3]))){
    const action=req.method==='DELETE'?'trash':parts[3],input=await body(req);
    if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('Choose a saved book revision.');
    const book=await withBookLock(id,async()=>{
     const book=action==='restore'?await loadRaw(id):await load(id);currentRevision(book,input.revision);
     if(action==='restore'&&!book.deletedAt)throw Object.assign(new Error('This book is already on your bookshelf. Refresh My books.'),{status:409});
     if(action==='rename'){
      if(typeof input.title!=='string'||input.title.trim().length<3||input.title.length>100)throw new Error('Title must have 3–100 characters.');
      if(book.title===input.title.trim())return book;
      book.title=input.title.trim();book.checks={editorial:false,tradition:false,rights:false,metadata:false};
     }
     const date=new Date().toISOString();if(action==='trash')book.deletedAt=date;else if(action==='restore')delete book.deletedAt;
     book.revision++;book.updatedAt=date;(book.history??=[]).push({at:date,action:action==='trash'?'Book moved to Trash':action==='restore'?'Book restored from Trash':'Book renamed; review marks reset'});
     await save(book);return book;
    });json(res,200,{...book,preflight:preflight(book)});return;
   }
   if(req.method==='POST'&&parts.length===4&&parts[3]==='review-manuscript'){
    const input=await body(req);if(textBusy)throw Object.assign(new Error('Another writing or continuity request is running.'),{status:409});textBusy=true;
    try{const result=await withBookLock(id,async()=>{const book=await load(id);currentRevision(book,input.revision);return reviewManuscript(book,await getKey(envPath));});json(res,200,result);}finally{textBusy=false;}return;
   }
   if(req.method==='POST'&&parts.length===4&&parts[3]==='check-continuity'){
    const input=await body(req);if(textBusy)throw Object.assign(new Error('Another writing or continuity request is running.'),{status:409});textBusy=true;
    try{const result=await withBookLock(id,async()=>{const book=await load(id);currentRevision(book,input.revision);if(!Number.isInteger(input.scene)||!book.scenes[input.scene-1]?.image||!book.characterSheet)throw new Error('Choose an illustrated scene with a character reference.');const scene=book.scenes[input.scene-1],neighbors=await Promise.all(book.scenes.filter(s=>Math.abs(s.index-input.scene)===1&&s.image).map(async s=>({sceneIndex:s.index,buffer:await readFile(path.join(assets,s.image.file))})));return checkContinuity(book,input.scene,{reference:await readFile(path.join(assets,book.characterSheet.file)),scene:await readFile(path.join(assets,scene.image.file)),neighbors},await getKey(envPath));});json(res,200,result);}finally{textBusy=false;}return;
   }
   if(parts[3]==='takes'&&parts.length===4){
    if(req.method==='GET'){const book=await load(id);json(res,200,summarizeTakes(book,await readSidecar('takes',id)));return;}
    if(req.method==='POST'){
     const input=await body(req),image=input.kind==='image';if(image?imageJobs>=2:textBusy)throw Object.assign(new Error('Another generation is using this provider slot.'),{status:409});if(image)imageJobs++;else textBusy=true;
     try{const result=await withBookLock(id,async()=>{const book=await load(id);currentRevision(book,input.revision);if(image)await ensureManualPageArtApproved(id);const scene=validateTakeRequest(book,input),records=await readSidecar('takes',id);if(records.length>=100)throw new Error('This book already has 100 saved alternatives.');const key=await getKey(envPath);let value,metadata;
      if(image){const draft=structuredClone(book),target=draft.scenes[input.scene-1];target.art=target.art+'\nPublisher alternative direction, subject to source and tradition: '+input.instruction;const generated=await generateIllustration(draft,target,key,await readFile(path.join(assets,book.characterSheet.file)),'draft',await styleReferenceBuffer(book,assets)),name=book.id+'-'+scene.index+'-'+randomUUID()+'.png';await writeFile(path.join(assets,name),generated.buffer,{flag:'wx'});value={file:name,url:'/assets/'+name,width:generated.buffer.readUInt32BE(16),height:generated.buffer.readUInt32BE(20),reference:book.characterSheet.file,...(book.referenceStyle?{styleReference:book.styleReference?.file}:{}),model:generated.model,quality:'draft',prompt:generated.prompt,usage:generated.usage,createdAt:new Date().toISOString()};value=stampSceneAsset(book,scene.index,value,{operation:'generated',requestOverrides:{brief:target.art}});metadata=generated;}
      else{metadata=await suggestText(book,key,'sceneText',scene,scene.text,null,input.instruction);value=metadata.suggestion;}
      records.push(createTake(book,input,value,{model:metadata.model,usage:metadata.usage}));await writeSidecar('takes',id,records);return summarizeTakes(book,records);});json(res,201,result);}finally{if(image)imageJobs--;else textBusy=false;}return;
    }
   }
   if(req.method==='POST'&&parts[3]==='takes'&&parts.length===6&&parts[5]==='apply'){
    const input=await body(req),book=await withBookLock(id,async()=>{const current=await load(id);currentRevision(current,input.revision);const records=await readSidecar('takes',id);let takeId=parts[4];const originalTake=records.find(t=>t.id===takeId);if(!originalTake)throw new Error('Alternative not found.');
     if(input.choice==='candidate'&&input.text!==undefined&&originalTake.kind==='text'&&input.text!==originalTake.value){if(typeof input.text!=='string'||!input.text.trim()||input.text.length>2400)throw new Error('Use 1–2,400 characters for the edited alternative.');applyTake(current,records,takeId,input);if(records.length>=100)throw new Error('This book already has 100 alternatives.');const edited=createTake(current,{revision:current.revision,scene:originalTake.scene,kind:'text',instruction:'Editor revision of take '+originalTake.id},input.text,{model:'editor-revised'});records.push(edited);takeId=edited.id;await writeSidecar('takes',id,records);}
     const updated=applyTake(current,records,takeId,input);await save(updated);return updated;});json(res,200,{...book,preflight:preflight(book)});return;
   }
   if(parts.length===4&&parts[3]==='rights'){
    if(req.method==='GET'){const book=await load(id);json(res,200,{bookId:id,revision:book.revision,...summarizeRightsRecords(book,await readSidecar('rights',id))});return;}
    if(req.method==='POST'){const input=await body(req),summary=await withBookLock(id,async()=>{const book=await load(id),records=await readSidecar('rights',id);records.push(createRightsRecord(book,input,records));await writeSidecar('rights',id,records);return proofSummary(book);});json(res,201,summary);return;}
   }
   if(parts.length===4&&parts[3]==='proofs'){
    if(req.method==='GET'){json(res,200,await proofSummary(await load(id)));return;}
    if(req.method==='POST'){const input=await body(req),summary=await withBookLock(id,async()=>{const book=await load(id),records=await proofRecords(id);if(records.length>=1000)throw new Error('This book has reached the 1,000 proof-record limit.');const record=createProofRecord(book,input);records.push(record);await writeProofRecords(id,records);return proofSummary(book);});json(res,201,summary);return;}
   }
   if(req.method==='POST'&&parts[3]==='issues'&&(parts.length===4||(parts.length===6&&parts[5]==='actions'))){
    const input=await body(req),summary=await withBookLock(id,async()=>{const book=await load(id),issues=await readSidecar('issues',id);if(parts.length===4){if(issues.length>=1000)throw new Error('This book has reached the 1,000 issue limit.');issues.push(createProofIssue(book,input));}else{const index=issues.findIndex(item=>item.id===parts[4]);if(index<0)throw Object.assign(new Error('Page issue not found.'),{status:404});issues[index]=updateProofIssue(book,issues[index],input);}await writeSidecar('issues',id,issues);return proofSummary(book);});json(res,parts.length===4?201:200,summary);return;
   }
   if(req.method==='GET'&&parts[3]==='versions'){
    const book=await load(id);if(parts.length===4){json(res,200,await revisions.list(book));return;}
    if(parts.length===5){const snapshot=await revisions.get(book,Number(parts[4]));json(res,200,{...snapshot,preflight:preflight(snapshot)});return;}
   }
   if(req.method==='POST'&&parts.length===4&&parts[3]==='preview-resource'){
    const input=await body(req),book=await load(id);currentRevision(book,input.revision);json(res,200,await resources.preview(book,input.resourceId,{applyTypography:input.applyTypography}));return;
   }
   if(req.method==='POST'&&parts.length===4&&['restore-version','apply-resource'].includes(parts[3])){
    const input=await body(req),book=await withBookLock(id,async()=>{const current=await load(id);currentRevision(current,input.revision);const updated=parts[3]==='restore-version'?restoreBookRevision(current,await revisions.get(current,input.sourceRevision)):await resources.apply(current,input.resourceId,{applyTypography:input.applyTypography});await save(updated);return updated;});
    json(res,200,{...book,preflight:preflight(book)});return;
   }
   if(req.method==='POST'&&parts[3]==='suggest'){
    const input=await body(req),book=await load(id),scene=book.scenes[Number(input.scene??1)-1];let image=null;
    if(['sceneText','art','imageEdit'].includes(input.target)&&(!Number.isInteger(input.scene)||!scene))throw new Error('Choose an existing scene from 1 to '+book.scenes.length+'.');
    if(input.target==='characterEdit'&&book.characterSheet)image=await readFile(path.join(assets,book.characterSheet.file));if(input.target==='imageEdit'&&scene?.image)image=await readFile(path.join(assets,scene.image.file));
    json(res,200,await suggestText(book,await getKey(envPath),input.target,scene,String(input.current||'').slice(0,6000),image,input.instruction??''));return;
   }
   if(req.method==='GET'&&parts.length===3){const book=await load(id);json(res,200,{...book,productionEditing:productionEditing(id),preflight:preflight(book),reviewContext:await proofSummary(book)});return;}
   if(req.method==='GET'&&parts[3]==='draft.pdf'){
    const bytes=await exportBook(await load(id),'pdf');res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'inline; filename="draft-interior.pdf"','Cache-Control':'no-store'});res.end(bytes);return;
   }
   if(req.method==='POST'&&parts[3]==='export'){
    const input=await body(req);const bytes=await exportBook(await load(id),'zip',input.print===true);res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="book-package.zip"'});res.end(bytes);return;
   }
   if(req.method==='PATCH'&&parts.length===3){
    const requestOwnsLock=!locks.has(id);if(requestOwnsLock)locks.add(id);
    try{const input=await body(req,8*1024*1024);
    const saved=await jobs.withPageEdits(id,async productionJob=>{
     const ownsLock=!locks.has(id);if(!ownsLock&&!productionJob&&!requestOwnsLock)throw Object.assign(new Error('This book has an operation in progress.'),{status:409});if(ownsLock)locks.add(id);
     try{return await withBookCommit(id,async()=>{const book=await load(id),before=structuredClone(book);
     if(input.revision!==book.revision){let base;try{base=await revisions.get(book,input.revision);}catch{}if(!base||!canRebaseArtwork(base,book))throw Object.assign(new Error('Another edit changed this book. Your local draft is protected. Reopen and recover it against the latest saved version.'),{status:409});}
     if(input.sceneCount!==undefined&&input.sceneCount!==book.scenes.length)throw new Error('Story length is set when creating a book. Use Pages to arrange its physical pages.');
     if(!Array.isArray(input.scenes)||input.scenes.length!==book.scenes.length||input.scenes.some(s=>!s||typeof s.text!=='string'||s.text.length<1||s.text.length>2400))throw new Error('Keep all '+book.scenes.length+' scenes, each with text of 1–2400 characters.');
     if(typeof input.title!=='string'||input.title.trim().length<3||input.title.length>100)throw new Error('Title must have 3-100 characters.');
     const referenceStyle=input.referenceStyle===undefined?book.referenceStyle:normalizeReferenceStyle(input.referenceStyle);
     const designs=input.scenes.map(s=>validateDesign(s.design)),layout=layoutForSave(input,book),cover=coverForSave(input,{...book,format:layout.format}),supplements=supplementsForSave(input,book),sources=sceneSourcesForSave(input.scenes,book.scenes),editorial=input.editorial===undefined?book.editorial:validateEditorial(input.editorial,book);if(input.series!==undefined&&(typeof input.series!=='string'||input.series.length>240))throw new Error('Series must be text of at most 240 characters.');if(input.scenes.some(s=>typeof s.art!=='string'||s.art.length<3||s.art.length>2400))throw new Error('Illustration briefs must have 3–2400 characters.');
     const changed=JSON.stringify(referenceStyle)!==JSON.stringify(book.referenceStyle)||layout.changed||cover.changed||supplements.changed||sources.changed||JSON.stringify(editorial)!==JSON.stringify(book.editorial)||(input.series!==undefined&&input.series!==book.metadata.series)||book.title!==input.title||book.scenes.some((s,i)=>s.text!==input.scenes[i].text||s.art!==input.scenes[i].art||JSON.stringify(s.design)!==JSON.stringify(designs[i]))||(input.author!==undefined&&book.metadata.author!==input.author)||(input.imprint!==undefined&&book.metadata.imprint!==input.imprint)||book.metadata.description!==(input.description||book.metadata.description)||book.metadata.keywords.join('|')!==(input.keywords||book.metadata.keywords).join('|')||book.characterGuide!==(input.characterGuide||book.characterGuide);
     if(referenceStyle)book.referenceStyle=referenceStyle;else delete book.referenceStyle;await ensureStyleReference(book,{root,assets});book.layout=layout.layout;book.format=layout.format;if(layout.pageSequence===undefined)delete book.pageSequence;else book.pageSequence=layout.pageSequence;if(cover.coverDesign!==undefined)book.coverDesign=cover.coverDesign;if(editorial!==undefined)book.editorial=editorial;if(input.series!==undefined)book.metadata.series=input.series;
     book.parentNote=supplements.parentNote;book.discussion=supplements.discussion;book.title=input.title.trim();book.scenes.forEach((s,i)=>{s.text=input.scenes[i].text;s.art=input.scenes[i].art;s.source=sources.sources[i];s.design=designs[i];});if(input.author!==undefined)book.metadata.author=String(input.author||'').slice(0,120);if(input.imprint!==undefined)book.metadata.imprint=String(input.imprint||'').slice(0,120);
     book.metadata.description=String(input.description||book.metadata.description).slice(0,4000);if(Array.isArray(input.keywords)&&input.keywords.length<=7)book.metadata.keywords=input.keywords.map(x=>String(x).slice(0,50));
     book.characterGuide=String(input.characterGuide||book.characterGuide).slice(0,6000);
     if(productionJob)assertCompletedPageEdits(before,book);
     book.checks=changed||productionJob?{editorial:false,tradition:false,rights:false,metadata:false}:Object.fromEntries(Object.keys(book.checks).map(k=>[k,input.checks?.[k]===true]));
     book.revision++;book.updatedAt=new Date().toISOString();book.history.push({at:book.updatedAt,action:changed?'Manuscript or credits edited; review marks reset':'Review marks updated'});await save(book);return book;
     });}finally{if(ownsLock)locks.delete(id);}
    });json(res,200,{...saved,productionEditing:productionEditing(id),preflight:preflight(saved)});
    }finally{if(requestOwnsLock)locks.delete(id);}return;
   }
   if(req.method==='POST'&&parts.length===4&&parts[3]==='upload-reference'){
    const input=await body(req,28*1024*1024),book=await withBookLock(id,async()=>{const current=await load(id);currentRevision(current,input.revision);const upload=decodeReferenceUpload(input),name=current.id+'-characters-'+randomUUID()+'.png';await writeFile(path.join(assets,name),upload.buffer,{flag:'wx'});if(current.characterSheet)(current.characterHistory??=[]).push(current.characterSheet);current.characterSheet={file:name,url:'/assets/'+name,width:upload.width,height:upload.height,model:'user-upload',originalName:upload.originalName,originalType:upload.originalType,sourceWidth:upload.sourceWidth,sourceHeight:upload.sourceHeight,createdAt:new Date().toISOString()};current.characterSheet=stampCharacterAsset(current,current.characterSheet,{operation:'uploaded'});const prior=current.provenance.images||'';if(!prior.includes('User-uploaded character reference'))current.provenance.images=(prior&&prior!=='Not generated'?prior+'; ':'')+'User-uploaded character reference';current.revision++;current.updatedAt=new Date().toISOString();current.checks={editorial:false,tradition:false,rights:false,metadata:false};current.history.push({at:current.updatedAt,action:'Character reference uploaded; earlier page illustrations need consistency review.'});await save(current);return current;});json(res,200,{...book,preflight:preflight(book)});return;
   }
   if(req.method==='POST'&&parts[3]==='characters'){
    const input=await body(req);
    if(locks.has(id)||imageJobs>=2){json(res,409,{error:'An image operation is already running.'});return;}locks.add(id);imageJobs++;
    try{const book=await load(id);if(!Number.isInteger(input.revision)||input.revision!==book.revision){json(res,409,{error:'The book changed. Reopen it before generating a character reference.'});return;}await generateReferenceFor(book,await getKey(envPath));json(res,200,{...book,preflight:preflight(book)});}finally{locks.delete(id);imageJobs--;}return;
   }
   if(req.method==='POST'&&['edit-characters','edit-image'].includes(parts[3])){
    if(locks.has(id)||imageJobs>=2){json(res,409,{error:'Another image operation is running. Please wait.'});return;}
    const input=await body(req),instruction=String(input.instruction||'').trim();if(instruction.length<4||instruction.length>2500)throw new Error('Describe the visual changes in 4–2500 characters.');
    const character=parts[3]==='edit-characters';if(!character&&(!Number.isInteger(input.scene)||input.scene<1))throw new Error('Choose a scene.');
    if(!['draft','print'].includes(input.quality||'draft'))throw new Error('Choose an image quality.');if(locks.has(id)||imageJobs>=2){json(res,409,{error:'Another image operation is running. Please wait.'});return;}locks.add(id);imageJobs++;
    try{const book=await load(id);if(input.revision!==book.revision){json(res,409,{error:'The book changed. Reopen it before editing artwork.'});return;}
     if(!character&&!book.scenes[input.scene-1])throw new Error('Choose an existing scene from 1 to '+book.scenes.length+'.');
     if(!character)await ensureManualPageArtApproved(id);
     const scene=character?null:book.scenes[input.scene-1],source=character?book.characterSheet:scene.image;if(!character)ensureArtworkEditable(scene);if(!source)throw new Error('Generate the original image first.');
     if(!character&&!book.characterSheet)throw new Error('Create the character reference first.');
     let maskBuffer=null;
     if(!character&&input.strokes?.length){
      if(!Array.isArray(input.strokes)||input.strokes.length>200||input.strokes.some(s=>!['paint','erase'].includes(s.mode)||!Number.isFinite(s.width)||s.width<.001||s.width>1||!Array.isArray(s.points)||s.points.length>4000||s.points.some(p=>!Array.isArray(p)||p.length!==2||p.some(v=>!Number.isFinite(v)||v<0||v>1))))throw new Error('Invalid selection mask.');
      const maskId=randomUUID(),maskJSON=path.join(data,maskId+'.json'),maskPNG=path.join(data,maskId+'.png');await writeFile(maskJSON,JSON.stringify({width:source.width,height:source.height,strokes:input.strokes}));await run(process.env.PYTHON||'python',[path.join(root,'make_mask.py'),maskJSON,maskPNG],{windowsHide:true,timeout:15000});maskBuffer=await readFile(maskPNG);
     }
     const result=await editArtwork(book,await getKey(envPath),instruction,await readFile(path.join(assets,source.file)),character?null:await readFile(path.join(assets,book.characterSheet.file)),maskBuffer,input.quality||'draft',character);
     const name=book.id+'-'+(character?'characters':scene.index)+'-'+randomUUID()+'.png';await writeFile(path.join(assets,name),result.buffer);
     const asset={file:name,url:'/assets/'+name,width:result.buffer.readUInt32BE(16),height:result.buffer.readUInt32BE(20),model:result.model,quality:input.quality||'draft',prompt:result.prompt,usage:result.usage,editInstruction:instruction,derivedFrom:source.file,masked:Boolean(maskBuffer),createdAt:new Date().toISOString()};
     if(character){(book.characterHistory??=[]).push(book.characterSheet);book.characterSheet=stampCharacterAsset(book,asset,{operation:'edited',parentAsset:source});}else{(scene.imageHistory??=[]).push(scene.image);asset.reference=book.characterSheet.file;scene.image=stampSceneAsset(book,scene.index,asset,{operation:'edited',parentAsset:source});}
     book.provenance.images='AI-generated / AI-edited artwork';book.checks={editorial:false,tradition:false,rights:false,metadata:false};book.revision++;book.updatedAt=new Date().toISOString();book.history.push({at:book.updatedAt,action:character?'Character sheet edited from instructions':`Scene ${scene.index} edited${maskBuffer?' with a selection mask':''}`});await save(book);json(res,200,{...book,preflight:preflight(book)});
    }finally{locks.delete(id);imageJobs--;}return;
   }
   if(req.method==='POST'&&parts[3]==='restore-image'){
    if(locks.has(id)){json(res,409,{error:'This book has an operation in progress.'});return;}locks.add(id);
    try{const input=await body(req,8*1024*1024),book=await load(id);if(input.revision!==book.revision)throw new Error('Reopen the book before restoring a version.');const character=input.character===true;const scene=character?null:book.scenes[Number(input.scene)-1];if(!character&&!scene)throw new Error('Invalid scene.');if(!character)ensureArtworkEditable(scene);const versions=character?(book.characterHistory||[]):(scene.imageHistory||[]),asset=versions.find(a=>a.file===input.file);if(!asset)throw new Error('Image version not found.');if(character){versions.push(book.characterSheet);book.characterSheet={...asset};}else{versions.push(scene.image);scene.image={...asset};}book.checks={editorial:false,tradition:false,rights:false,metadata:false};book.revision++;book.updatedAt=new Date().toISOString();book.history.push({at:book.updatedAt,action:'Previous image version restored'});await save(book);json(res,200,{...book,preflight:preflight(book)});}finally{locks.delete(id);}return;
   }
   if(req.method==='POST'&&parts[3]==='illustrate'){
    if(locks.has(id)||imageJobs>=2){json(res,409,{error:'An illustration is already generating. Wait for it to finish.'});return;}
    const input=await body(req);if(!Number.isInteger(input.scene)||input.scene<1)throw new Error('Choose an existing scene.');
    if(locks.has(id)||imageJobs>=2){json(res,409,{error:'An illustration is already generating. Wait for it to finish.'});return;}locks.add(id);imageJobs++;
    try{const book=await load(id),scene=book.scenes[input.scene-1];if(input.revision!==book.revision){json(res,409,{error:'The book changed. Reopen it before generating artwork.'});return;}
     if(!scene)throw new Error('Choose an existing scene from 1 to '+book.scenes.length+'.');
     await ensureManualPageArtApproved(id);
     if(!book.characterSheet)throw new Error('Generate the character reference sheet first.');
     if(!['draft','print'].includes(input.quality))throw new Error('Choose draft or print image quality.');
     await generateSceneFor(book,scene,await getKey(envPath),input.quality);json(res,200,{...book,preflight:preflight(book)});
    }finally{locks.delete(id);imageJobs--;}return;
   }
  }
  if(req.method==='GET'&&parts[0]==='assets'&&parts.length===2&&/^[0-9a-f-]+(?:(?:characters|style)-)?[0-9a-f-]+\.png$/.test(parts[1])){const bytes=await readFile(path.join(assets,parts[1]));res.writeHead(200,{'Content-Type':'image/png'});res.end(bytes);return;}
  if(req.method==='GET'&&(/^\/fonts\/(SourceSerif4|SourceSans3)-(Regular|Bold|Italic|BoldItalic)\.ttf$/.test(url.pathname)||/^\/fonts\/OFL-(SourceSerif4|SourceSans3)\.txt$/.test(url.pathname))){const file=path.join(root,'public',url.pathname.slice(1));const bytes=await readFile(file);res.writeHead(200,{'Content-Type':file.endsWith('.ttf')?'font/ttf':'text/plain; charset=utf-8','Cache-Control':'no-cache'});res.end(bytes);return;}
  if(req.method==='GET'&&url.pathname==='/lib/editorial.mjs'){res.writeHead(200,{'Content-Type':'text/javascript','Cache-Control':'no-cache'});res.end(await readFile(path.join(root,'lib/editorial.mjs')));return;}
  const staticFiles={'/batch-production-ui.js':'batch-production-ui.js','/batch-production-ui.css':'batch-production-ui.css','/publishing-records-ui.js':'publishing-records-ui.js','/publishing-records-ui.css':'publishing-records-ui.css','/publishing-ledger-ui.js':'publishing-ledger-ui.js','/publishing-ledger.css':'publishing-ledger.css','/draft-recovery.js':'draft-recovery.js','/change-tracking.js':'change-tracking.js','/change-tracking-ui.js':'change-tracking-ui.js','/change-tracking-ui.css':'change-tracking-ui.css','/writing-quality.js':'writing-quality.js','/prompt-registry.js':'prompt-registry.js','/workspace-ui.js':'workspace-ui.js','/book-length.js':'book-length.js','/creation-navigation.js':'creation-navigation.js','/reference-styles.js':'reference-styles.js','/reference-style-ui.js':'reference-style-ui.js','/reference-style-ui.css':'reference-style-ui.css','/image-resolution.js':'image-resolution.js','/book-format.js':'book-format.js','/book-settings.js':'book-settings.js','/page-sequence.js':'page-sequence.js','/page-manager.js':'page-manager.js','/page-manager.css':'page-manager.css','/writing-metrics.js':'writing-metrics.js','/writing-pipeline-ui.js':'writing-pipeline-ui.js','/writing-pipeline.css':'writing-pipeline.css','/':'index.html','/app.js':'app.js','/alternate-takes.js':'alternate-takes.js','/continuity-ui.js':'continuity-ui.js','/manuscript-review-ui.js':'manuscript-review-ui.js','/storyboard.js':'storyboard.js','/art-direction.js':'art-direction.js','/read-along.js':'read-along.js','/read-along-export.js':'read-along-export.js','/format-planner.js':'format-planner.js','/format-planner.css':'format-planner.css','/print-formats.js':'print-formats.js','/print-formats.json':'print-formats.json','/economics.js':'economics.js','/build-plan.js':'build-plan.js','/production.js':'production.js','/jobs-ui.js':'jobs-ui.js','/creation-flow.css':'creation-flow.css','/creation-review.js':'creation-review.js','/resources-ui.js':'resources-ui.js','/project-import.js':'project-import.js','/editor-review.js':'editor-review.js','/proof-ui.js':'proof-ui.js','/rights-ui.js':'rights-ui.js','/review-package.js':'review-package.js','/proof-issues.js':'proof-issues.js','/reference-upload.js':'reference-upload.js','/layer-selection.js':'layer-selection.js','/story-review.js':'story-review.js','/cover-model.js':'cover-model.js','/cover-model.json':'cover-model.json','/cover-designer.js':'cover-designer.js','/cover-designer.css':'cover-designer.css','/layout-presets.js':'layout-presets.js','/page-model.js':'page-model.js','/page-model.json':'page-model.json','/fonts.css':'fonts.css','/open-source.txt':'open-source.txt','/editor.js':'editor.js','/editor.css':'editor.css','/style.css':'style.css','/blueprint.html':'blueprint.html'};
  if(req.method==='GET'&&staticFiles[url.pathname]){const file=staticFiles[url.pathname];res.writeHead(200,{'Content-Type':file.endsWith('.css')?'text/css':file.endsWith('.js')?'text/javascript':file.endsWith('.json')?'application/json':file.endsWith('.txt')?'text/plain; charset=utf-8':'text/html; charset=utf-8','Cache-Control':'no-cache'});res.end(await readFile(path.join(root,'public',file)));return;}
  if(req.method==='GET'&&url.pathname==='/blueprint.pdf'){res.writeHead(200,{'Content-Type':'application/pdf'});res.end(await readFile(path.join(workspace,'outputs','Shumi-Publishing-Blueprint.pdf')));return;}
  json(res,404,{error:'Not found.'});
 }catch(err){if(!res.headersSent)json(res,err.status||(err.code==='ENOENT'?404:400),{...(err.job?{job:err.job}:{}),error:err.code==='ENOENT'?'The requested file is not available.':err.name==='TimeoutError'?'The request timed out. It may still be billable; no automatic retry was made.':err.message});else res.end();}finally{if(trackedWrite)activeWorkspaceWrites--;}
});
server.listen(port,'127.0.0.1',()=>console.log(`Shumi Book Studio: http://127.0.0.1:${port}`));
