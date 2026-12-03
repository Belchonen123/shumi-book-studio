import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {describeGenerationFailure,generationError} from './generation-errors.mjs';
import {generateManuscript} from './openai.mjs';
import {createJobEngine} from './jobs.mjs';
import {options,makeBook} from './core.mjs';

const work=fileURLToPath(new URL('../../../work/',import.meta.url));
const settings={storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'ai',layout:'facing'};
const manuscript=()=>({scenes:Array.from({length:12},(_,i)=>({text:`Offline test scene ${i+1}: Ruth shares the journey with Naomi.`,art:'Ruth and Naomi on an ancient road.',source:'Ruth 1'})),parentNote:'An original fixture retelling.',discussion:['What happened?','Who helped?','How can we help?'],characterGuide:'Ruth and Naomi are adults.',description:'A fixture description.',keywords:['ruth story','kindness','family','harvest','bible children','read aloud','tanakh'],storyCraft:null});
const response=value=>new Response(JSON.stringify({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(value)}]}],model:'offline-error-fixture'}),{status:200});

test('safe failure categories replace exceptions instead of exposing provider text, credentials or stacks',()=>{
 const secret='sk-proj-DO-NOT-PERSIST',examples=[
  [new Error('The API quota or rate limit was reached. '+secret),'provider_limit',/billing/],
  [new Error('The API key was rejected. '+secret),'api_key_rejected',/saved key/],
  [new Error('This project does not have access to the requested model. '+secret),'model_access_denied',/permissions/],
  [new Error('The AI request timed out. '+secret),'provider_timeout',/timed out/],
  [new Error('The writing stage was incomplete. '+secret),'incomplete_response',/incomplete/],
  [new Error('Scene 3 has an invalid or unsupported Ruth reference: '+secret),'invalid_source_reference',/source citation/],
  [new Error('Writing pipeline: complete duplicate scenes remain after revision. '+secret),'duplicate_scenes',/duplicate scenes/],
  [Object.assign(new Error(secret),{code:'AUTHORIZATION_CAP'}),'local_authorization_cap',/blocked this request before it was sent/],
  [Object.assign(new Error(secret),{code:'UNKNOWN_RESERVATION'}),'local_reservation_unknown',/positive per-request reservation/],
  [Object.assign(new Error(secret),{code:'STORAGE_ERROR'}),'local_ledger_storage',/request was not sent/],
  [Object.assign(new Error(secret),{code:'constructor'}),'unknown_generation_failure',/classified safely/],
  [Object.assign(new Error(secret+'\nC:\\private\\keyfile\n<script>bad</script>'),{stack:secret}),'unknown_generation_failure',/classified safely/],
  [Object.assign(new Error(secret),{generationCode:secret}),'unknown_generation_failure',/classified safely/]
 ];
 for(const [error,code,pattern]of examples){const safe=describeGenerationFailure(error);assert.equal(safe.errorCode,code);assert.match(safe.error,pattern);assert.ok(!JSON.stringify(safe).includes(secret));assert.ok(!JSON.stringify(safe).includes('private'));assert.ok(!JSON.stringify(safe).includes('<script>'));}
 assert.equal(describeGenerationFailure(generationError('invalid_manuscript_keywords')).errorCode,'invalid_manuscript_keywords');
});

test('manuscript validation reports the specific missing field without returning any generated content',async()=>{
 const previous=globalThis.fetch;let current,calls=0;globalThis.fetch=async()=>{calls++;return response(current);};
 const changes=[['scenes',[],'invalid_manuscript_scenes'],['keywords',['secret generated phrase'],'invalid_manuscript_keywords'],['discussion',[],'invalid_manuscript_questions'],['parentNote','','invalid_manuscript_note'],['characterGuide','','invalid_manuscript_cast'],['description','','invalid_manuscript_description'],['storyCraft',{},'invalid_manuscript_craft']];
 try{for(const [field,value,code]of changes){current={...manuscript(),[field]:value};const before=calls;await assert.rejects(generateManuscript(options(settings),'offline-test-key'),error=>{assert.equal(error.generationCode,code);assert.match(error.message,/Nothing was saved/);assert.ok(!error.message.includes('secret generated phrase'));return true;});assert.equal(calls,before+1);}}
 finally{globalThis.fetch=previous;}
});

async function jobFixture(run){
 const directory=await mkdtemp(path.join(work,'generation-error-job-')),books=new Map();
 const adapter={loadBook:async id=>structuredClone(books.get(id)||null),runStep:context=>run({...context,books})};
 const engine=await createJobEngine({directory,adapter});return {engine,books,directory};
}

test('missing keywords persist a safe actionable failure before a book exists and require explicit retry',async()=>{
 const previous=globalThis.fetch;let valid=false,calls=0;globalThis.fetch=async()=>{calls++;const value=manuscript();if(!valid)value.keywords=['private fixture phrase'];return response(value);};
 const f=await jobFixture(async({job,book,step,beginAttempt,books})=>{const attempt=await beginAttempt();if(step.kind==='manuscript'){const generated=await generateManuscript(options(job.options),'sk-proj-test-key-never-persist');book=makeBook(options(job.options),generated);book.id=job.bookId;}else{book.characterSheet={file:'offline-reference.png'};book.revision++;}(book.productionSteps??=[]).push({jobId:job.id,attemptId:attempt.id});books.set(book.id,book);});
 try{
  const created=await f.engine.create({options:settings,scope:'foundation',requestLimit:3});await f.engine.waitForIdle();let job=await f.engine.get(created.id);
  assert.equal(job.status,'failed');assert.equal(job.requestsUsed,1);assert.equal(calls,1);assert.equal(job.bookReady,false);assert.equal(f.books.size,0);assert.equal(job.errorCode,'invalid_manuscript_keywords');assert.match(job.error,/exactly seven valid keyword phrases/);assert.match(job.message,/may be billable/);assert.match(job.message,/No book has been saved yet/);assert.doesNotMatch(job.message,/Review the saved book/);assert.equal(job.requiresRetryConfirmation,true);assert.equal(job.attempts[0].status,'uncertain');assert.equal(job.attempts[0].errorCode,job.errorCode);
  await assert.rejects(f.engine.resume(job.id),error=>{assert.equal(error.status,409);assert.doesNotMatch(error.message,/Review the saved book/);return true;});assert.equal(calls,1);
  const disk=await readFile(path.join(f.directory,job.id+'.json'),'utf8');assert.ok(!disk.includes('sk-proj-test-key-never-persist'));assert.ok(!disk.includes('private fixture phrase'));assert.ok(!disk.includes('stack'));
  valid=true;await f.engine.resume(job.id,{confirmRetry:true});await f.engine.waitForIdle();job=await f.engine.get(job.id);assert.equal(job.status,'complete');assert.equal(job.requestsUsed,3);assert.equal(calls,2);assert.equal(job.error,null);assert.equal(job.errorCode,null);assert.equal(job.bookReady,true);
 }finally{await f.engine.shutdown();globalThis.fetch=previous;}
});

test('provider failure preserves an existing draft and missing configuration blocks before an attempt',async()=>{
 const draft=makeBook(options(settings),manuscript()),f=await jobFixture(async({beginAttempt})=>{await beginAttempt();throw new Error('The API quota or rate limit was reached. secret detail');});f.books.set(draft.id,draft);
 try{const created=await f.engine.create({bookId:draft.id,scope:'foundation',requestLimit:1});await f.engine.waitForIdle();const job=await f.engine.get(created.id);assert.equal(job.errorCode,'provider_limit');assert.match(job.message,/Review the saved draft/);assert.equal(job.bookReady,true);assert.equal(job.requestsUsed,1);assert.deepEqual(f.books.get(draft.id),draft);assert.ok(!(await readFile(path.join(f.directory,job.id+'.json'),'utf8')).includes('secret detail'));}finally{await f.engine.shutdown();}
 const g=await jobFixture(async()=>{throw new Error('Save OPENAI_API_KEY in the workspace .env.local first.');});try{const created=await g.engine.create({options:settings,requestLimit:1});await g.engine.waitForIdle();const job=await g.engine.get(created.id);assert.equal(job.status,'blocked');assert.equal(job.errorCode,'missing_api_key');assert.equal(job.requestsUsed,0);assert.equal(job.requiresRetryConfirmation,false);assert.match(job.error,/Set up the key/);}finally{await g.engine.shutdown();}
});
