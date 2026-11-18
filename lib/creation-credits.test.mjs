import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {options,makeBook} from './core.mjs';
import {createJobEngine} from './jobs.mjs';
const settings={storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',layout:'overlay',mode:'ai'};

test('creation credits are optional, trimmed and scoped to the new book rather than inferred or remembered',()=>{
 const named=makeBook(options({...settings,author:'  A. Example  ',imprint:'  Example & Co.  '}));assert.equal(named.metadata.author,'A. Example');assert.equal(named.metadata.imprint,'Example & Co.');
 for(const fields of [{},{author:'',imprint:''},{author:'  ',imprint:'\t'}]){const unnamed=makeBook(options({...settings,...fields}));assert.equal(unnamed.metadata.author,'');assert.equal(unnamed.metadata.imprint,'');}
 const authorOnly=makeBook(options({...settings,author:'Writer'}));assert.equal(authorOnly.metadata.author,'Writer');assert.equal(authorOnly.metadata.imprint,'');
});

test('creation credits reject nonstrings and oversized values before a book can be constructed',()=>{
 for(const key of ['author','imprint']){for(const value of [null,1,false,{},[], 'x'.repeat(121)])assert.throws(()=>options({...settings,[key]:value}),/120 characters/);assert.equal(options({...settings,[key]:'x'.repeat(120)})[key].length,120);}
});

async function fixture(directory,books=new Map()){
 directory??=await mkdtemp(path.join(fileURLToPath(new URL('../../../work/',import.meta.url)),'creation-credits-'));const attempts=[];
 const engine=await createJobEngine({directory,adapter:{loadBook:async id=>structuredClone(books.get(id)||null),async runStep({job,book,step,beginAttempt}){const attempt=await beginAttempt();attempts.push({bookId:job.bookId,kind:step.kind});if(step.kind==='manuscript'){book=makeBook(options(job.options));book.id=job.bookId;}else{book.revision++;if(step.kind==='characters')book.characterSheet={file:job.bookId+'-reference.png'};else book.scenes[step.scene-1].image={file:job.bookId+'-'+step.scene+'.png',reference:book.characterSheet.file};}(book.productionSteps??=[]).push({jobId:job.id,attemptId:attempt.id});books.set(book.id,structuredClone(book));}}});return {engine,directory,books,attempts};
}

test('a complete automatic job retains creation credits through all14 requests and durable idempotent retries',async()=>{
 const f=await fixture(),input={options:{...settings,author:'  Fixture Writer  ',imprint:'  Fixture Press  '},workflow:'automatic',scope:'book',quality:'print',requestLimit:14,clientRequestId:randomUUID()};
 const job=await f.engine.create(input);await f.engine.waitForIdle(job.id);const done=await f.engine.get(job.id),book=f.books.get(job.bookId);assert.equal(done.status,'complete');assert.equal(done.requestsUsed,14);assert.equal(f.attempts.length,14);assert.equal(book.metadata.author,'Fixture Writer');assert.equal(book.metadata.imprint,'Fixture Press');assert.equal(book.scenes.filter(scene=>scene.image).length,12);assert.ok(Object.values(book.checks).every(value=>!value));
 const disk=JSON.parse(await readFile(path.join(f.directory,job.id+'.json'),'utf8'));assert.equal(disk.options.author,'Fixture Writer');assert.equal(disk.options.imprint,'Fixture Press');
 const normalized={...input,options:{...settings,author:'Fixture Writer',imprint:'Fixture Press'}};assert.equal((await f.engine.create(normalized)).id,job.id);
 for(const changed of [{author:'Different Writer'},{imprint:'Different Press'},{author:''}])await assert.rejects(f.engine.create({...normalized,options:{...normalized.options,...changed}}),error=>error.status===409);
 await f.engine.shutdown();const restored=await fixture(f.directory,f.books);assert.equal((await restored.engine.create(normalized)).id,job.id);assert.equal(restored.attempts.length,0);assert.equal((await restored.engine.get(job.id)).options.author,'Fixture Writer');await restored.engine.shutdown();
});

test('omitted or blank credits keep the legacy normalized request fingerprint and do not start another job',async()=>{
 const f=await fixture(),input={options:settings,scope:'foundation',quality:'draft',requestLimit:2,clientRequestId:randomUUID()},job=await f.engine.create(input);await f.engine.waitForIdle(job.id);const parsed=options(settings),legacyOptions={storyId:parsed.story.id,title:parsed.title,age:parsed.age,style:parsed.style,layout:parsed.layout,mode:'ai'};
 const fingerprint=createHash('sha256').update(JSON.stringify({bookId:null,options:legacyOptions,quality:'draft',scope:'foundation',requestLimit:2})).digest('hex');assert.equal(job.requestFingerprint,fingerprint);
 const repeated=await f.engine.create({...input,options:{...settings,author:' ',imprint:''}});assert.equal(repeated.id,job.id);assert.equal(Object.hasOwn(repeated.options,'author'),false);assert.equal(Object.hasOwn(repeated.options,'imprint'),false);assert.equal(f.attempts.length,2);
 const before=f.attempts.length;await assert.rejects(f.engine.create({...input,clientRequestId:randomUUID(),options:{...settings,author:'x'.repeat(121)}}),/120 characters/);assert.equal(f.attempts.length,before);await f.engine.shutdown();
});
