import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {createJobDesk} from '../public/jobs-ui.js';

// A deliberately small DOM surface for the actual delegated UI handlers. No
// browser, network, timer loop, user library, or provider is involved.
function attributes(markup) {
 const values={};
 for(const match of markup.matchAll(/([\w-]+)(?:="([^"]*)")?/g))values[match[1]]=match[2]??'';
 return values;
}
function element(tag,attrs={},parent=null) {
 const node={tagName:tag.toUpperCase(),parentElement:parent,children:[],attributes:attrs,dataset:{},value:attrs.value??'',checked:Object.hasOwn(attrs,'checked'),hidden:false};
 for(const [key,value] of Object.entries(attrs))if(key.startsWith('data-'))node.dataset[key.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=value;
 node.hasAttribute=name=>Object.hasOwn(attrs,name);
 node.getAttribute=name=>attrs[name]??null;
 node.matches=selector=>selector.split(',').some(part=>{
  part=part.trim();if(part==='input')return tag==='input';if(part.startsWith('#'))return attrs.id===part.slice(1);
  const match=part.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);
  return Boolean(match&&node.hasAttribute(match[1])&&(match[2]===undefined||attrs[match[1]]===match[2]));
 });
 node.contains=child=>Boolean(child&&(child===node||node.children.some(item=>item.contains(child))));
 node.closest=selector=>node.matches(selector)?node:parent?.closest(selector)??null;
 node.querySelectorAll=selector=>{const [first,...rest]=selector.trim().split(/\s+/);if(rest.length)return node.querySelectorAll(first).flatMap(scope=>scope.querySelectorAll(rest.join(' ')));return node.children.flatMap(child=>[...(child.matches(selector)?[child]:[]),...child.querySelectorAll(selector)]);};
 node.querySelector=selector=>node.querySelectorAll(selector)[0]??null;
 node.scrollIntoView=()=>{};
 return node;
}
function fakeDOM(t) {
 const previousDocument=globalThis.document,previousStorage=globalThis.sessionStorage;
 const body=element('body'),list=element('div',{id:'job-list'}),banner=element('section'),connection=element('p'),pending=element('div'),handlers=new Map(),storage=new Map();
 let html='';
 const document={activeElement:body,body,querySelector(selector){
  if(selector==='#job-list')return list;if(selector==='#job-progress')return banner;if(selector==='#jobs-connection')return connection;if(selector==='#pending-job-start')return pending;
  return list.querySelector(selector);
 },addEventListener(type,handler){if(!handlers.has(type))handlers.set(type,[]);handlers.get(type).push(handler);}};
 Object.defineProperty(list,'innerHTML',{get:()=>html,set(value){
  if(list.contains(document.activeElement))document.activeElement=body;
  html=value;list.children=[];
  for(const match of value.matchAll(/<article\b([^>]*)>([\s\S]*?)<\/article>/g)){
   const card=element('article',attributes(match[1]),list);list.children.push(card);
   const formMatch=match[2].match(/<form\b([^>]*)>([\s\S]*?)<\/form>/);
   if(formMatch){const form=element('form',attributes(formMatch[1]),card);card.children.push(form);
    for(const inputMatch of formMatch[2].matchAll(/<input\b([^>]*)>/g))form.children.push(element('input',attributes(inputMatch[1]),form));
   }
  }
 }});
 globalThis.document=document;
 globalThis.sessionStorage={getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,String(value)),removeItem:key=>storage.delete(key)};
 t.after(()=>{if(previousDocument===undefined)delete globalThis.document;else globalThis.document=previousDocument;if(previousStorage===undefined)delete globalThis.sessionStorage;else globalThis.sessionStorage=previousStorage;});
 return {document,list,banner,storage,focus:node=>{document.activeElement=node;},async dispatch(type,target){
  const event={target,relatedTarget:body,preventDefault(){this.defaultPrevented=true;}};
  for(const handler of handlers.get(type)||[])await handler(event);
  // Allow focusout implementations to settle a microtask or zero-delay timer.
  await new Promise(resolve=>setTimeout(resolve,0));
  return event;
 },async blur(node){document.activeElement=body;return this.dispatch('focusout',node);}};
}
function job(overrides={}) {
 return {id:'91111111-1111-4111-8111-111111111111',bookId:'92222222-2222-4222-8222-222222222222',bookReady:true,title:'Fixture book',status:'failed',requestLimit:14,requestsUsed:1,completedImages:0,scope:'book',quality:'draft',requiresRetryConfirmation:true,activeStep:{attemptId:'attempt-one'},createdAt:'2026-11-18T00:00:00Z',updatedAt:'2026-11-18T00:00:00Z',...overrides};
}
function fixture(t,initial=job()) {
 const dom=fakeDOM(t),calls=[],toasts=[];let snapshot=initial;
 const desk=createJobDesk({api:async(url,method='GET',input)=>{
  calls.push({url,method,input:structuredClone(input)});
  if(method==='POST'){snapshot={...snapshot,status:'queued',active:true,requiresRetryConfirmation:false};return structuredClone(snapshot);}
  return snapshot?[structuredClone(snapshot)]:[];
 },toast:(message,error)=>toasts.push({message,error}),openBook(){},onBooksChanged(){},isJobsView:()=>true,navigate(){}});
 return {...dom,desk,calls,toasts,setSnapshot:value=>{snapshot=value;},get form(){return dom.list.querySelector('[data-job-resume]');},get limit(){return dom.list.querySelector('[data-job-limit]');},get confirmation(){return dom.list.querySelector('[data-job-confirm]');}};
}

test('focused request input defers a poll repaint, then focusout flushes the final state without another server change',async t=>{
 const f=fixture(t);await f.desk.refresh();
 const input=f.limit;input.value='19';f.focus(input);const oldHTML=f.list.innerHTML;
 f.setSnapshot(job({status:'complete',requiresRetryConfirmation:false,activeStep:null,completedImages:12}));
 await f.desk.refresh();
 assert.equal(f.desk.jobs[0].status,'complete');
 assert.equal(f.list.innerHTML,oldHTML,'polling must not replace an input being edited');
 assert.equal(input.value,'19');
 await f.blur(input);
 assert.match(f.list.innerHTML,/Ready to edit/);
 assert.equal(f.form,null,'the finished job must lose obsolete resume controls');
 const settled=f.list.innerHTML;await f.desk.refresh();assert.equal(f.list.innerHTML,settled);
});

test('a deferred poll preserves a draft limit but never carries checked approval to a different uncertain attempt',async t=>{
 const f=fixture(t);await f.desk.refresh();
 f.confirmation.checked=true;const input=f.limit;input.value='21';f.focus(input);
 f.setSnapshot(job({requestsUsed:2,activeStep:{attemptId:'attempt-two'},updatedAt:'2026-11-18T00:01:00Z'}));
 await f.desk.refresh();await f.blur(input);
 assert.equal(f.limit.value,'21','an unsubmitted request-limit draft remains editable');
 assert.equal(f.confirmation.checked,false,'new uncertainty requires a fresh explicit approval');
});

test('submitting a stale focused form cannot authorize a newly uncertain attempt',async t=>{
 const f=fixture(t);await f.desk.refresh();
 f.confirmation.checked=true;const staleForm=f.form;f.focus(f.limit);
 f.setSnapshot(job({requestsUsed:2,activeStep:{attemptId:'attempt-two'}}));await f.desk.refresh();
 await f.dispatch('submit',staleForm);
 assert.equal(f.calls.filter(call=>call.method==='POST').length,0,'old checked consent is not consent for a different attempt');
 assert.ok(f.toasts.some(item=>item.error),'the publisher must be told to review the changed attempt');
});

test('a submitted retry consumes its checkbox approval and repaints even when Enter leaves the input focused',async t=>{
 const f=fixture(t);await f.desk.refresh();f.confirmation.checked=true;
 const input=f.limit,confirmation=f.confirmation,form=f.form;input.value='17';f.focus(input);
 await f.dispatch('submit',form);
 const calls=f.calls.filter(call=>call.method==='POST');assert.equal(calls.length,1);
 assert.equal(calls[0].input.requestLimit,17);assert.equal(calls[0].input.confirmRetry,true);
 assert.equal(confirmation.checked,false,'submitted authorization must be consumed');
 assert.equal(f.form,null,'active work must replace the old retry form immediately');
 assert.match(f.list.innerHTML,/Pause to edit/);
});

const startInput={options:{storyId:'ruth',title:'Fixture book',age:'3-5',style:'Soft watercolor',layout:'facing'},quality:'draft',scope:'book',requestLimit:14};
function startDesk(api) {
 return createJobDesk({api,toast(){},openBook(){},onBooksChanged(){},isJobsView:()=>true,navigate(){}});
}

test('Continue creation opens each unfinished job state without starting, resuming or approving work',async t=>{
 fakeDOM(t);const calls=[],navigated=[];let saved;
 const desk=createJobDesk({api:async(url,method='GET')=>{calls.push({url,method});return [job({id:'other-job',bookId:'other-book'}),structuredClone(saved)];},toast(){},openBook(){},onBooksChanged(){},isJobsView:()=>true,navigate:view=>navigated.push(view)});
 for(const state of [
  {status:'paused',active:false,checkpoint:null},
  {status:'paused',active:false,checkpoint:{kind:'characters',revision:3,referenceFile:'cast.png'}},
  {status:'failed',active:false,requiresRetryConfirmation:true},
  {status:'running',active:true},
  {status:'limit_reached',active:false},
 ]){
  saved=job({...state,requestsUsed:6,requestLimit:17});
  const opened=await desk.openExisting(saved.bookId);
  assert.deepEqual(opened,saved,'the exact saved progress and checkpoint must survive navigation');
  assert.equal(navigated.at(-1),'jobs');
 }
 assert.equal(calls.length,5);assert.ok(calls.every(call=>call.url==='/api/jobs'&&call.method==='GET'));
 saved=job({status:'complete'});assert.equal(await desk.openExisting(saved.bookId),null);
 assert.equal(navigated.length,5,'a finished job does not block new missing work');
});

test('fresh lookup errors propagate and never fall back to starting work',async t=>{
 fakeDOM(t);const calls=[];let response=new Error('Connection lost');
 const desk=startDesk(async(url,method='GET')=>{calls.push({url,method});if(response instanceof Error)throw response;return response;});
 await assert.rejects(desk.openExisting('book'),/Connection lost/);
 response={error:'unavailable'};await assert.rejects(desk.openExisting('book'),/Could not check saved creation progress/);
 assert.ok(calls.every(call=>call.method==='GET'));
});

test('a duplicate-job race returns the existing run without retrying and clears the rejected new-start token',async t=>{
 const dom=fakeDOM(t),saved=job({status:'paused',requestsUsed:6,requestLimit:17}),calls=[];
 const desk=startDesk(async(url,method='GET')=>{calls.push({url,method});throw Object.assign(new Error('Already exists'),{status:409,job:structuredClone(saved)});});
 const opened=await desk.start({bookId:saved.bookId,requestLimit:14});
 assert.deepEqual(opened,saved);assert.deepEqual(desk.jobs,[saved]);
 assert.equal(calls.length,1);assert.equal(calls[0].url,'/api/jobs');
 assert.equal(dom.storage.has('shumi-pending-production-start'),false);
});

test('unrelated conflicts cannot redirect to another book or a completed run',async t=>{
 fakeDOM(t);
 for(const conflict of [undefined,job({bookId:'different-book'}),job({status:'complete'}),job({id:null}),job({status:undefined})]){
  const desk=startDesk(async()=>{throw Object.assign(new Error('Conflict requires attention'),{status:409,job:conflict});});
  await assert.rejects(desk.start({bookId:job().bookId}),/Conflict requires attention/);
 }
});

const appStartSource=readFileSync(new URL('../public/app.js',import.meta.url),'utf8').split('async function startAutomaticBook(')[1].split("\nwindow.addEventListener('beforeunload'")[0];
function libraryStart(overrides={}){
 const context=vm.createContext({health:{aiConfigured:true},books:[],productionRequestCount:()=>14,toast(){},...overrides});
 vm.runInContext('async function startAutomaticBook('+appStartSource,context);return context.startAutomaticBook;
}

test('library continuation checks existing progress even without an API key, and stops safely if lookup fails',async()=>{
 for(const failure of [false,true]){
  const calls=[],toasts=[];
  const run=libraryStart({health:{aiConfigured:false},jobDesk:{async openExisting(id){calls.push(id);if(failure)throw new Error('Offline');return job();},async start(){assert.fail('must not create a job');}},toast:(...args)=>toasts.push(args)});
  await run({bookId:job().bookId});assert.deepEqual(calls,[job().bookId]);
  if(failure)assert.match(toasts[0][0],/Could not check saved creation progress/);
  else assert.equal(toasts.length,0);
 }
});

test('library starts missing work only after a successful empty lookup, then focuses the returned job',async()=>{
 const events=[];
 const run=libraryStart({jobDesk:{async openExisting(id){events.push(['lookup',id]);return null;},async start(input){events.push(['start',input.bookId]);return job();},focusJob(id){events.push(['focus',id]);}}});
 await run({bookId:job().bookId});assert.deepEqual(events,[['lookup',job().bookId],['start',job().bookId],['focus',job().id]]);
});

test('an uncertain creation retains the same idempotency token across a desk reload and an explicit retry',async t=>{
 const dom=fakeDOM(t),saved=new Map(),posts=[];let discloseSaved=false;
 const api=async(url,method='GET',input)=>{
  if(method!=='POST')return discloseSaved?[...saved.values()].map(value=>structuredClone(value)):[];
  posts.push(structuredClone(input));
  if(!saved.has(input.clientRequestId))saved.set(input.clientRequestId,job({clientRequestId:input.clientRequestId,status:'queued',active:true,requiresRetryConfirmation:false}));
  if(posts.length===1)throw new TypeError('Fixture lost response');
  discloseSaved=true;return structuredClone(saved.get(input.clientRequestId));
 };
 const first=startDesk(api);await assert.rejects(first.start(structuredClone(startInput)),/lost response/);
 const stored=JSON.parse(dom.storage.get('shumi-pending-production-start'));
 assert.match(stored.clientRequestId,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
 assert.deepEqual(stored.input,startInput);
 const reopened=startDesk(api);const recovered=await reopened.start(structuredClone(startInput));
 assert.equal(posts.length,2);assert.equal(posts[0].clientRequestId,posts[1].clientRequestId);
 assert.equal(saved.size,1,'the retry must identify the original creation');
 assert.equal(recovered.clientRequestId,stored.clientRequestId);
 assert.equal(dom.storage.has('shumi-pending-production-start'),false,'confirmed creation clears only its recovery checkpoint');
});

test('a different new book cannot replace an unresolved creation request',async t=>{
 const dom=fakeDOM(t);let posts=0;
 const desk=startDesk(async(url,method='GET')=>{if(method==='POST'){posts++;throw new TypeError('Fixture lost response');}return [];});
 await assert.rejects(desk.start(structuredClone(startInput)),/lost response/);
 const before=dom.storage.get('shumi-pending-production-start');
 await assert.rejects(desk.start({...startInput,options:{...startInput.options,title:'A different book'}}),/previous unconfirmed/);
 assert.equal(posts,1,'changing the title must not bypass unresolved creation protection');
 assert.equal(dom.storage.get('shumi-pending-production-start'),before);
});

test('a lost creation response reconciled from saved jobs is reported as success instead of inviting a duplicate start',async t=>{
 const dom=fakeDOM(t);let saved=null,posts=0;
 const desk=startDesk(async(url,method='GET',input)=>{
  if(method!=='POST')return saved?[structuredClone(saved)]:[];
  posts++;saved=job({clientRequestId:input.clientRequestId,status:'queued',active:true,requiresRetryConfirmation:false});
  throw new TypeError('Fixture lost response');
 });
 const recovered=await desk.start(structuredClone(startInput));
 assert.equal(posts,1);assert.equal(recovered.id,saved.id);
 assert.equal(desk.jobs[0].clientRequestId,saved.clientRequestId);
 assert.equal(dom.storage.has('shumi-pending-production-start'),false);
});
