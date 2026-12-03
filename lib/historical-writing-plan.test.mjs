import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createJobEngine} from './jobs.mjs';
import {options,makeBook} from './core.mjs';
import {validateWritingPlan} from './writing-pipeline.mjs';
import {generateManuscript,setProviderObserver} from './openai.mjs';

const work=fileURLToPath(new URL('../../../work/',import.meta.url));
const settings={storyId:'tanakh-miriam',age:'3-5',style:'Soft watercolor',layout:'facing',mode:'ai'};
function oldPlan(){return {promise:'A people reaches safety.',voice:'Gentle concrete language.',emotionalArc:'Fear to relief and gratitude.',endingPayoff:'Miriam and the women sing.',sourceCautions:['Keep violence off-page.'],model:'historical-fixture',usage:{input_tokens:100,output_tokens:200},scenes:Array.from({length:12},(_,i)=>({index:i+1,source:i===0?'Israel leaves Egypt':'The people cross the sea',event:'A saved historic planning note.',change:'A new part of the crossing comes into view.',emotion:'Relief.',pageTurn:'What comes next?',pictureRole:'Show the next supported moment.'}))};}
function oldJob({status='complete',bookId=randomUUID(),hasBook=true}={}){return {version:1,id:randomUUID(),bookId,title:'Historical Miriam fixture',status,stage:status==='complete'?'complete':'manuscript',workflow:'automatic',writingMode:'polished',quality:'draft',scope:'foundation',requestLimit:5,requestsUsed:1,completedImages:0,totalImages:12,referenceFile:null,hadBook:hasBook,bookReady:hasBook,options:settings,createdAt:'2026-11-17T10:00:00.000Z',updatedAt:'2026-11-17T11:00:00.000Z',pauseRequested:false,requiresRetryConfirmation:false,activeStep:null,attempts:[{id:randomUUID(),number:1,kind:'writing_plan',status:'saved',startedAt:'2026-11-17T10:00:00.000Z'}],limitChanges:[],error:null,writingPipeline:{plan:{attemptId:'historical-plan',value:oldPlan()}}};}

test('historical completed Miriam plans load without source migration or modification of saved job/book bytes',async()=>{
 const directory=await mkdtemp(join(work,'historical-plan-')),job=oldJob(),book=makeBook(options(settings),{scenes:Array.from({length:12},()=>({text:'Miriam lifted her timbrel.',art:'Women sing after the crossing.',source:'Exodus 15:20-21'})),parentNote:'Read with a caregiver.',characterGuide:'Miriam is an adult.',discussion:['What happened?','Who sang?','What do you notice?'],description:'Historical fixture only.',keywords:Array(7).fill('fixture'),storyCraft:null});
 book.id=job.bookId;book.title=job.title;const jobPath=join(directory,job.id+'.json'),bookPath=join(directory,'fixture-book.txt'),jobBytes=JSON.stringify(job,null,1)+'\n',bookBytes=JSON.stringify(book,null,3)+'\n';await writeFile(jobPath,jobBytes);await writeFile(bookPath,bookBytes);
 let requests=0;const engine=await createJobEngine({directory,adapter:{loadBook:async()=>JSON.parse(await readFile(bookPath,'utf8')),runStep:async()=>{requests++;throw new Error('No startup generation allowed');}}});
 try{const loaded=await engine.get(job.id);assert.equal(loaded.status,'complete');assert.deepEqual(loaded.writingPipeline.plan.value,job.writingPipeline.plan.value);assert.equal(loaded.writingPipeline.plan.value.scenes[0].source,'Israel leaves Egypt');assert.equal(await readFile(jobPath,'utf8'),jobBytes);assert.equal(await readFile(bookPath,'utf8'),bookBytes);assert.equal(requests,0);}
 finally{await engine.shutdown();}
});

test('historical source exemption is structural only; normal validation and resumed drafting reject before provider/count',async()=>{
 const source=options(settings).story,plan=oldPlan();assert.equal(validateWritingPlan(plan,source,12,{checkSources:false}).scenes.length,12);assert.throws(()=>validateWritingPlan(plan,source,12),/invalid or unsupported Exodus reference/);
 const malformed=structuredClone(plan);malformed.scenes[0].event='';assert.throws(()=>validateWritingPlan(malformed,source,12,{checkSources:false}),/source event/);
 const directory=await mkdtemp(join(work,'historical-resume-')),job=oldJob({status:'paused',hasBook:false}),file=join(directory,job.id+'.json'),bytes=JSON.stringify(job);await writeFile(file,bytes);
 const previous=globalThis.fetch;let calls=0,admissions=0,begin;
 globalThis.fetch=async()=>{calls++;throw new Error('No provider request expected');};
 const restore=setProviderObserver({before:async()=>{admissions++;return begin();},after:async()=>{},error:async()=>{}});
 const engine=await createJobEngine({directory,adapter:{loadBook:async()=>null,runStep:async context=>{begin=context.beginAttempt;await generateManuscript({...options(context.job.options),writingPlan:context.job.writingPipeline.plan.value},'offline-fixture-only');}}});
 try{assert.equal(await readFile(file,'utf8'),bytes,'Startup leaves a paused historical record untouched');await engine.resume(job.id);await engine.waitForIdle();const blocked=await engine.get(job.id);assert.equal(blocked.status,'blocked');assert.equal(blocked.errorCode,'invalid_source_reference');assert.equal(blocked.requestsUsed,1,'The historical planning attempt remains the sole counted attempt');assert.equal(blocked.attempts.length,1);assert.equal(calls,0);assert.equal(admissions,0);assert.deepEqual(blocked.writingPipeline.plan.value,plan);}
 finally{await engine.shutdown();restore();globalThis.fetch=previous;}
});
