import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openPublishingLedger,validateLedgerSettings,sanitizeProviderUsage,estimateProviderRequest,ledgerCSV} from './publishing-ledger.mjs';
import {setProviderObserver,generateManuscript,generateCharacterSheet} from './openai.mjs';
import {options,makeBook} from './core.mjs';
import {renderPublishingLedger,createPublishingLedgerDesk} from '../public/publishing-ledger-ui.js';

const work=fileURLToPath(new URL('../../../work/',import.meta.url));
const event={endpoint:'responses',model:'gpt-4.1-mini',operation:'childrens_book',bookId:'book-a',jobId:'job-a'};
async function fixture(){await mkdir(work,{recursive:true});const directory=await mkdtemp(join(work,'ledger-'));return {directory,ledger:await openPublishingLedger({directory})};}
const settings=(snapshot,extra={})=>({expectedRevision:snapshot.settingsRevision,capEnabled:false,capUsd:null,reservationUsd:null,rates:[],...extra});
const actual=(extra={})=>({idempotencyKey:randomUUID(),type:'expense',amountUsd:12.5,date:'2026-11-18',bookId:'book-a',category:'Proof copy',note:'Receipt checked.',recordedBy:'Publisher',...extra});
const manuscript=()=>({scenes:Array.from({length:12},(_,i)=>({text:`Ruth gathered barley in scene ${i+1}.`,art:'Ruth gathers in the field.',source:'Ruth 2:2-3'})),parentNote:'Read with a caregiver.',characterGuide:'Ruth and Naomi are adults.',description:'A retelling for families.',discussion:['Who helped?','What changed?','What do you notice?'],keywords:['Ruth story','Bible children','kindness story','harvest book','family reading','picture book','belonging'],storyCraft:null});
const response=(value=manuscript(),extra={})=>new Response(JSON.stringify({id:'resp_fixture123',status:'completed',model:'gpt-4.1-mini',usage:{input_tokens:1000,output_tokens:400,total_tokens:1400,input_tokens_details:{cached_tokens:200},output_tokens_details:{reasoning_tokens:0}},output:[{content:[{type:'output_text',text:JSON.stringify(value)}]}],...extra}));

test('concurrent budget admission reserves durably before calls and refuses unknown amounts',async()=>{
 const {ledger,directory}=await fixture();let snapshot=await ledger.snapshot();
 await ledger.updateSettings(settings(snapshot,{capEnabled:true,capUsd:2.5,reservationUsd:null}));
 await assert.rejects(ledger.startRequest(event),error=>error.code==='UNKNOWN_RESERVATION'&&/amount is currently unknown/.test(error.message));
 snapshot=await ledger.snapshot();assert.equal(snapshot.requests.length,0);
 await ledger.updateSettings(settings(snapshot,{capEnabled:true,capUsd:2.5,reservationUsd:1}));
 const settled=await Promise.allSettled(Array.from({length:8},()=>ledger.startRequest(event)));
 assert.equal(settled.filter(row=>row.status==='fulfilled').length,2);assert.equal(settled.filter(row=>row.status==='rejected').length,6);
 assert.ok(settled.filter(row=>row.status==='rejected').every(row=>row.reason.code==='AUTHORIZATION_CAP'));
 snapshot=await ledger.snapshot();assert.equal(snapshot.budget.committedUsd,2);assert.equal(snapshot.budget.remainingUsd,.5);
 const disk=JSON.parse(await readFile(join(directory,'publishing-ledger.json'),'utf8'));assert.equal(disk.requests.length,2);assert.ok(disk.requests.every(row=>row.status==='started'&&row.reservationMicros===1_000_000));
 await assert.rejects(ledger.updateSettings(settings(snapshot,{capEnabled:true,capUsd:1,reservationUsd:1})),/below already committed/);
});

test('failed and uncertain attempts retain reservations; explicit reconciliation is versioned and idempotent',async()=>{
 const {ledger}=await fixture();await ledger.updateSettings(settings(await ledger.snapshot(),{capEnabled:true,capUsd:3,reservationUsd:1}));
 const a=await ledger.startRequest(event),b=await ledger.startRequest(event);
 const failed=await ledger.finishRequest(a.id,{status:'failed',httpStatus:429,errorCode:'provider_limit'});
 const uncertain=await ledger.finishRequest(b.id,{status:'uncertain',errorCode:'provider_timeout'});
 assert.equal((await ledger.snapshot()).budget.committedUsd,2);
 const before=(await ledger.snapshot()).revision;
 assert.deepEqual(await ledger.finishRequest(a.id,{status:'failed',httpStatus:429,errorCode:'provider_limit'}),failed);
 assert.equal((await ledger.snapshot()).revision,before);
 await assert.rejects(ledger.finishRequest(a.id,{status:'succeeded'}),/already has a result/);
 await assert.rejects(ledger.reconcileRequest(b.id,{idempotencyKey:randomUUID(),expectedRevision:1,outcome:'uncertain',releaseReservation:true,note:'Checked the provider account.',recordedBy:'Publisher'}),/request changed/);
 const input={idempotencyKey:randomUUID(),expectedRevision:uncertain.revision,outcome:'failed',releaseReservation:true,note:'Provider record checked; release this allowance.',recordedBy:'Publisher'};
 const reconciled=await ledger.reconcileRequest(b.id,input);assert.equal(reconciled.reservationReleased,true);assert.equal(reconciled.reconciliations[0].previousStatus,'uncertain');
 assert.equal((await ledger.snapshot()).budget.committedUsd,1);assert.deepEqual(await ledger.reconcileRequest(b.id,input),reconciled);
 await assert.rejects(ledger.reconcileRequest(b.id,{...input,idempotencyKey:randomUUID(),expectedRevision:reconciled.revision,releaseReservation:false}),/cannot be silently reinstated/);
});

test('restart recovers in-flight records as uncertain without releasing authorization or losing exact numeric usage',async()=>{
 const {ledger,directory}=await fixture();await ledger.updateSettings(settings(await ledger.snapshot(),{capEnabled:true,capUsd:10,reservationUsd:2,rates:[{model:event.model,basis:'tokens',inputPerMillionUsd:4,outputPerMillionUsd:10,cachedInputPerMillionUsd:1}]}));
 const first=await ledger.startRequest(event),second=await ledger.startRequest({...event,bookId:'book-b'});
 const usage={input_tokens:1000,output_tokens:200,total_tokens:1200,input_tokens_details:{cached_tokens:300,text_tokens:900,image_tokens:100},output_tokens_details:{reasoning_tokens:20}};
 const result=await ledger.finishRequest(first.id,{status:'succeeded',providerStatus:'completed',providerId:'resp_local123',usage});
 assert.deepEqual(result.usage,usage);assert.equal(result.estimatedUsd,.0051);
 const reopened=await openPublishingLedger({directory}),snapshot=await reopened.snapshot();
 assert.equal(snapshot.requests.find(row=>row.id===second.id).status,'uncertain');assert.equal(snapshot.requests.find(row=>row.id===second.id).errorCode,'restart_uncertain');assert.equal(snapshot.budget.committedUsd,4);
 assert.deepEqual(snapshot.requests.find(row=>row.id===first.id).usage,usage);assert.equal(snapshot.requests.find(row=>row.id===first.id).estimatedUsd,.0051);
 await reopened.updateSettings(settings(snapshot,{rates:[{model:event.model,basis:'request',perRequestUsd:99}]}));
 assert.equal((await reopened.snapshot()).requests.find(row=>row.id===first.id).estimatedUsd,.0051,'Historical estimate basis is frozen');
});

test('manual actuals are append-only, independent of estimates and correctly filtered by book',async()=>{
 const {ledger}=await fixture();await ledger.updateSettings(settings(await ledger.snapshot(),{rates:[{model:event.model,basis:'request',perRequestUsd:2.25}]}));
 const a=await ledger.startRequest(event);await ledger.finishRequest(a.id,{status:'succeeded'});
 const input=actual({requestId:a.id});const record=await ledger.addEntry(input);assert.deepEqual(await ledger.addEntry(input),record);
 await assert.rejects(ledger.addEntry({...input,amountUsd:20}),/different details/);
 await ledger.addEntry(actual({type:'revenue',amountUsd:50,category:'Royalties'}));await ledger.addEntry(actual({bookId:'book-b',amountUsd:7.25}));
 const all=await ledger.snapshot(),one=await ledger.snapshot({bookId:'book-a'});
 assert.equal(all.totals.expensesUsd,19.75);assert.equal(all.totals.revenueUsd,50);assert.equal(all.totals.actualNetUsd,30.25);assert.equal(all.totals.estimatedProviderUsd,2.25);
 assert.equal(one.totals.expensesUsd,12.5);assert.equal(one.totals.actualNetUsd,37.5);assert.equal(one.entries.length,2);assert.equal(one.budget.unreservedRequests,1);
 await assert.rejects(ledger.addEntry(actual({bookId:'book-b',requestId:a.id})),/do not match/);
 for(const amountUsd of [-1,0,NaN,Infinity,1_000_001,'12'])await assert.rejects(ledger.addEntry(actual({amountUsd})),/amount|number/);
 await assert.rejects(ledger.addEntry(actual({date:'2026-02-30'})),/valid calendar date/);
});

test('estimates require explicit user rates and usable counters; unsafe usage fields never persist',async()=>{
 const {ledger,directory}=await fixture();const a=await ledger.startRequest({...event,prompt:'never save this',key:'never save key',image:'never save image'});
 const result=await ledger.finishRequest(a.id,{status:'succeeded',usage:{input_tokens:100,output_tokens:20,secret:'sk-proj-abcdefghijklmnop',input_tokens_details:{cached_tokens:10},unsupported:[1,2]},providerId:'sk-proj-abcdefghijklmnop'});
 assert.deepEqual(result.usage,{input_tokens:100,output_tokens:20,input_tokens_details:{cached_tokens:10}});assert.equal(result.usageComplete,false);assert.equal(result.estimatedUsd,null);assert.equal(result.providerId,null);
 const raw=await readFile(join(directory,'publishing-ledger.json'),'utf8');assert.ok(!raw.includes('sk-proj-'));assert.ok(!raw.includes('never save'));assert.ok(!raw.includes('unsupported'));
 assert.deepEqual(sanitizeProviderUsage(null),{usage:null,usageComplete:true});assert.equal(sanitizeProviderUsage({input_tokens:-1}).usageComplete,false);
 assert.equal(estimateProviderRequest({usage:{total_tokens:200},rateSnapshot:{basis:'tokens',inputPerMillionUsd:1,outputPerMillionUsd:1}}),null);
 assert.equal(estimateProviderRequest({usage:{input_tokens:10,output_tokens:5,input_tokens_details:{cached_tokens:11}},rateSnapshot:{basis:'tokens',inputPerMillionUsd:1,outputPerMillionUsd:1}}),null);
 await assert.rejects(ledger.addEntry(actual({note:'sk-proj-abcdefghijklmnop'})),/without credentials/);
 assert.throws(()=>validateLedgerSettings({capEnabled:true,capUsd:10,rates:[{model:'x',basis:'tokens',inputPerMillionUsd:-1,outputPerMillionUsd:2}]}),/number/);
});

test('CSV escapes formulas, quotes and multiline fields without confusing estimates and actuals',async()=>{
 const {ledger}=await fixture();await ledger.addEntry(actual({category:'=SUM(A1:A2)',note:'"Quoted", detail\nNew line',recordedBy:'@publisher'}));
 const csv=await ledger.csv();assert.ok(csv.startsWith('\uFEFF'));assert.match(csv,/"Actual USD","Estimated USD","Reserved USD"/);assert.match(csv,/"'=SUM\(A1:A2\)"/);assert.match(csv,/""Quoted"", detail\nNew line/);
 const snap=await ledger.snapshot();snap.entries[0].note='\t=malicious';assert.match(ledgerCSV(snap),/"'\t=malicious"/);
});

test('storage failure refuses new requests and unreadable registers fail closed',async()=>{
 const {ledger,directory}=await fixture();const original=join(directory,'publishing-ledger.json');await rename(original,join(directory,'saved.json'));await mkdir(original);
 await assert.rejects(ledger.startRequest(event),error=>error.code==='STORAGE_ERROR'&&/could not be saved/.test(error.message));assert.equal((await ledger.snapshot()).requests.length,0);
 const corrupt=await mkdtemp(join(work,'ledger-corrupt-'));await writeFile(join(corrupt,'publishing-ledger.json'),'{broken');await assert.rejects(openPublishingLedger({directory:corrupt}),/cannot be read/);
});

test('provider observation logs only metadata/usage, keeps successful content after recording failure, and blocks before fetch',async()=>{
 const prior=globalThis.fetch,events=[];let calls=0,restore;
 const o=options({storyId:'tanakh-ruth',age:'5-7',style:'Soft watercolor',mode:'ai'});
 try{
  globalThis.fetch=async()=>{calls++;return response();};
  restore=setProviderObserver({before:async event=>{events.push(['before',event]);return 'attempt-1';},after:async(token,event)=>{events.push(['after',token,event]);throw new Error('Storage failure private detail');},error:async(token,event)=>{events.push(['error',token,event]);}});
  const result=await generateManuscript(o,'offline-test-key');assert.equal(result.scenes.length,12);assert.equal(calls,1);assert.equal(events[0][1].operation,'childrens_book');
  assert.equal(events[1][2].usage.total_tokens,1400);assert.equal(events[2][2].errorCode,'recording_failed');assert.ok(!JSON.stringify(events).includes('offline-test-key'));assert.ok(!JSON.stringify(events).includes('Ruth gathers'));
  restore();restore=setProviderObserver({before:async()=>{throw new Error('Cap blocked before provider');},after:async()=>{},error:async()=>{}});
  await assert.rejects(generateManuscript(o,'offline-test-key'),/Cap blocked/);assert.equal(calls,1);
  restore();restore=null;await generateManuscript(o,'offline-test-key');assert.equal(calls,2,'No observer retains default behavior');
 }finally{restore?.();globalThis.fetch=prior;}
});

test('provider failures emit safe outcome categories and never expose raw errors or provider bodies',async()=>{
 const prior=globalThis.fetch,events=[];let restore=setProviderObserver({before:async()=>1,after:async(_,event)=>events.push(event),error:async(_,event)=>events.push(event)});
 const o=options({storyId:'tanakh-ruth',age:'5-7',style:'Soft watercolor',mode:'ai'});
 try{
  globalThis.fetch=async()=>{throw Object.assign(new Error('private secret network path'),{name:'TimeoutError'});};await assert.rejects(generateManuscript(o,'offline-key'),/timed out/);assert.deepEqual(events.pop(),{status:'uncertain',errorCode:'provider_timeout'});
  globalThis.fetch=async()=>new Response(JSON.stringify({error:{message:'private provider body'}}),{status:429});await assert.rejects(generateManuscript(o,'offline-key'),/quota or rate/);assert.deepEqual(events.pop(),{status:'failed',httpStatus:429,errorCode:'provider_limit'});
  globalThis.fetch=async()=>new Response('unreadable');await assert.rejects(generateManuscript(o,'offline-key'),/unreadable/);assert.deepEqual(events.pop(),{status:'uncertain',httpStatus:200,errorCode:'invalid_response'});
  globalThis.fetch=async()=>response(manuscript(),{status:'incomplete'});await assert.rejects(generateManuscript(o,'offline-key'),/incomplete/);assert.equal(events.pop().status,'failed');
 }finally{restore();globalThis.fetch=prior;}
});

test('image requests receive separate operation names and optional observer adds no provider payload fields',async()=>{
 const prior=globalThis.fetch,events=[];const {ledger}=await fixture();const restore=setProviderObserver({before:async e=>{events.push(e);return(await ledger.startRequest(e)).id;},after:(id,e)=>ledger.finishRequest(id,e),error:(id,e)=>ledger.finishRequest(id,e)});
 const o=options({storyId:'tanakh-ruth',age:'5-7',style:'Soft watercolor',mode:'ai'}),book=makeBook(o,manuscript());
 const png=Buffer.alloc(33);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.writeUInt32BE(13,8);png.write('IHDR',12);png.writeUInt32BE(1024,16);png.writeUInt32BE(1024,20);
 try{globalThis.fetch=async(_,init)=>{const body=JSON.parse(init.body);assert.equal(body.operation,undefined);assert.equal(body.reservationUsd,undefined);return new Response(JSON.stringify({data:[{b64_json:png.toString('base64')}],usage:{input_tokens:12,output_tokens:100}}));};await generateCharacterSheet(book,'offline-key');assert.equal(events[0].operation,'character_reference');assert.equal(events[0].size,'1024x1024');assert.equal((await ledger.snapshot()).requests[0].status,'succeeded');}
 finally{restore();globalThis.fetch=prior;}
});

test('ledger UI distinguishes actuals, estimates and local admission, escapes entries, and cleans up pending navigation',async()=>{
 const {ledger}=await fixture();await ledger.addEntry(actual({category:'<img src=x>',note:'<script>not markup</script>'}));const snapshot=await ledger.snapshot(),html=renderPublishingLedger(snapshot,[{id:'book-a',title:'<A Book>'}]);
 assert.match(html,/Recorded net/);assert.match(html,/separate from actuals/);assert.match(html,/not an OpenAI billing limit/);assert.match(html,/&lt;script&gt;/);assert.ok(!html.includes('<script>not markup'));assert.match(html,/data-ledger-settings/);assert.match(html,/Export CSV/);
 let resolveResponse;const pending=new Promise(resolve=>{resolveResponse=resolve;}),handlers=new Map(),host={innerHTML:'',addEventListener:(name,fn)=>handlers.set(name,fn),removeEventListener:name=>handlers.delete(name)};
 const desk=createPublishingLedgerDesk({api:()=>pending,getBooks:()=>[],toast:()=>{}}),render=desk.render(host);desk.destroy();host.innerHTML='Another page';resolveResponse(snapshot);await render;assert.equal(host.innerHTML,'Another page');assert.equal(handlers.size,0);
});
