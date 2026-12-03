import test from 'node:test';
import assert from 'node:assert/strict';
import {createJobDesk,jobNextAction,jobBriefMarkup} from '../public/jobs-ui.js';

function setup(t,job){
 const before={document:globalThis.document,storage:globalThis.sessionStorage},calls=[],opened=[],listeners=new Map(),banner={hidden:true,innerHTML:''},list={innerHTML:'',querySelectorAll:()=>[],contains:()=>false},page={innerHTML:''};let jobsView=false;
 globalThis.document={querySelector:selector=>selector==='#job-progress'?banner:selector==='#job-list'?list:null,addEventListener:(type,fn)=>listeners.set(type,fn)};globalThis.sessionStorage={getItem:()=>null};
 t.after(()=>{globalThis.document=before.document;globalThis.sessionStorage=before.storage;});
 const desk=createJobDesk({api:async(url,method='GET')=>{calls.push({url,method});return url==='/api/jobs'?[structuredClone(job)]:structuredClone(job);},toast:()=>{},openBook:(...args)=>opened.push(args),onBooksChanged:()=>{},isJobsView:()=>jobsView,navigate:()=>{}});
 return {desk,banner,list,page,opened,listeners,calls,setJobsView(value){jobsView=value;}};
}
const stopped=()=>({id:'stopped-job',bookId:'reserved-book-id',bookReady:false,status:'failed',stage:'writing_plan',scope:'book',writingMode:'polished',totalImages:28,completedImages:0,requestsUsed:1,requestLimit:33,requiresRetryConfirmation:true,message:'This attempt may have been billed. No automatic retry was made.',error:'The story plan did not include all 28 scenes. Review the job details, then retry when ready.',errorCode:'WRITING_PLAN_INVALID'});

test('title and Open editor use the refreshed book checkpoint without starting or approving creation',async t=>{
 const job={...stopped(),title:'Miriam’s Song',status:'paused',active:false,bookReady:true,checkpoint:{kind:'manuscript',revision:2}},f=setup(t,job);
 await f.desk.refresh();f.setJobsView(true);f.desk.render(f.page);
 assert.match(f.list.innerHTML,/class="job-title-button"[^>]*data-job-open="stopped-job"/);
 assert.match(f.list.innerHTML,/aria-label="Open editor for Miriam’s Song"/);
 assert.match(f.list.innerHTML,/>Open editor<\/button>/);
 job.checkpoint={kind:'characters',revision:3,referenceFile:'saved-cast.png'};
 const button={dataset:{jobOpen:job.id},hasAttribute:name=>name==='data-job-open'};
 await f.listeners.get('click')({target:{closest:()=>button}});
 assert.equal(f.opened.length,1);assert.equal(f.opened[0][0],job.bookId);assert.equal(f.opened[0][1].tab,'characters');
 assert.deepEqual(f.opened[0][1].job.checkpoint,job.checkpoint);
 assert.ok(f.calls.some(call=>call.url==='/api/jobs/stopped-job'));
 assert.ok(f.calls.every(call=>call.method==='GET'),'opening a book must not change production');
});

test('a stale editor button cannot open a book that started running or is finishing its current request',async t=>{
 const job={...stopped(),title:'Saved title',status:'paused',active:false,bookReady:true},f=setup(t,job);
 await f.desk.refresh();f.setJobsView(true);f.desk.render(f.page);
 const button={dataset:{jobOpen:job.id},hasAttribute:name=>name==='data-job-open'};
 for(const status of ['running','pausing']){
  job.status=status;job.active=true;
  await f.listeners.get('click')({target:{closest:()=>button}});
  assert.equal(f.opened.length,0);assert.match(f.list.innerHTML,/data-job-open="stopped-job" disabled/);
 }
 assert.match(f.list.innerHTML,/Open editor will be available as soon as it is saved/);
 job.status='paused';job.active=false;
 await f.desk.refresh();assert.doesNotMatch(f.list.innerHTML,/data-job-open="stopped-job" disabled/);
 await f.listeners.get('click')({target:{closest:()=>button}});
 assert.equal(f.opened.length,1);assert.ok(f.calls.every(call=>call.method==='GET'));
});

test('a pre-book writing failure explains the cause and retains deliberate retry authorization without an impossible open-book action',async t=>{
 const job=stopped(),f=setup(t,job);await f.desk.refresh();f.setJobsView(true);f.desk.render(f.page);
 assert.match(f.list.innerHTML,/What needs attention/);assert.ok(f.list.innerHTML.includes(job.error));assert.match(f.list.innerHTML,/This attempt may have been billed/);assert.match(f.list.innerHTML,/book is not ready to open/);assert.doesNotMatch(f.list.innerHTML,/data-job-open=|Open the saved book|I reviewed the saved book/);
 assert.match(f.list.innerHTML,/I reviewed the job details and authorize retrying/);assert.match(f.list.innerHTML,/data-job-confirm type="checkbox"[^>]*required/);assert.match(f.list.innerHTML,/Authorize retry &amp; resume|Authorize retry & resume/);
 assert.match(f.page.innerHTML,/<details class="job-details production-help"><summary>About automatic creation/);assert.doesNotMatch(f.page.innerHTML,/<details class="job-details production-help"[^>]*open/);
 const stale={dataset:{jobOpen:job.id},hasAttribute:name=>name==='data-job-open'};await f.listeners.get('click')({target:{closest:()=>stale}});assert.deepEqual(f.opened,[]);assert.ok(f.calls.every(call=>call.method==='GET'));
});

test('Production has one progress view; its floating banner reappears on other screens',async t=>{
 const job={...stopped(),status:'running',active:true,error:null,message:'Illustrating scene 19.',stage:'illustration',bookReady:true,completedImages:18},f=setup(t,job);await f.desk.refresh();assert.equal(f.banner.hidden,false);assert.match(f.banner.innerHTML,/18 \/ 28 illustrations saved/);
 f.setJobsView(true);f.desk.render(f.page);assert.equal(f.banner.hidden,true);assert.match(f.list.innerHTML,/progress max="28" value="18"/);assert.match(f.list.innerHTML,/Edit completed pages now/);
 f.setJobsView(false);f.desk.syncBanner();assert.equal(f.banner.hidden,false);assert.match(f.banner.innerHTML,/18 \/ 28 illustrations saved/);
});

test('failure text is escaped and next actions distinguish manuscript, characters and exhausted limits',async t=>{
 const job={...stopped(),error:'Returned <content> was invalid; review & retry.'},f=setup(t,job);await f.desk.refresh();f.setJobsView(true);f.desk.render(f.page);assert.match(f.list.innerHTML,/Returned &lt;content&gt; was invalid; review &amp; retry/);assert.doesNotMatch(f.list.innerHTML,/Returned <content>/);
 assert.match(jobNextAction({...job,status:'paused',bookReady:true,checkpoint:{kind:'manuscript'}}),/Read and edit the story/);assert.match(jobNextAction({...job,status:'paused',bookReady:true,checkpoint:{kind:'characters'}}),/Review the character reference/);assert.match(jobNextAction({...job,status:'limit_reached',requiresRetryConfirmation:false}),/increase the limit/);
});

test('saved brief shows the catalogue title and source reference without exposing its internal story ID',()=>{
 const job={...stopped(),title:'A Custom Book Title',options:{storyId:'tanakh-ruth',sceneCount:28}};
 const known=jobBriefMarkup(job,{title:'Ruth and the Kind Harvest',reference:'Ruth 1–4'});assert.match(known,/Ruth and the Kind Harvest · Ruth 1–4/);assert.match(known,/A Custom Book Title/);assert.doesNotMatch(known,/tanakh-ruth/);
 const unresolved=jobBriefMarkup(job);assert.match(unresolved,/Selected Bible story/);assert.doesNotMatch(unresolved,/tanakh-ruth/);assert.match(jobNextAction(job),/Review the failure details/);
});

test('foundation runs report saved story and cast stages, never illustrations that are outside their scope',async t=>{
 const job={...stopped(),scope:'foundation',totalImages:12,requestLimit:5},f=setup(t,job);await f.desk.refresh();
 assert.match(f.banner.innerHTML,/Foundation draft · Story pending · Characters pending/);assert.doesNotMatch(f.banner.innerHTML,/illustrations saved/);
 f.setJobsView(true);f.desk.render(f.page);assert.match(f.list.innerHTML,/<strong>0<small> \/ 2<\/small><\/strong><span>foundation stages saved/);assert.doesNotMatch(f.list.innerHTML,/illustrations saved|progress max=/);assert.match(f.list.innerHTML,/Story: pending/);assert.match(f.list.innerHTML,/Characters: pending/);
 job.bookReady=true;job.referenceFile='cast.png';job.status='complete';job.error=null;job.requiresRetryConfirmation=false;await f.desk.refresh();assert.match(f.list.innerHTML,/<strong>2<small> \/ 2<\/small><\/strong>/);assert.match(f.list.innerHTML,/Story: saved/);assert.match(f.list.innerHTML,/Characters: saved/);
});


test('title and editor remain available while remaining illustrations generate, without pausing or spending',async t=>{
 const job={...stopped(),title:'Working pages',status:'running',active:true,stage:'illustration',bookReady:true,completedImages:3},f=setup(t,job);
 await f.desk.refresh();f.setJobsView(true);f.desk.render(f.page);
 assert.doesNotMatch(f.list.innerHTML,/data-job-open="stopped-job" disabled/);assert.match(f.list.innerHTML,/Edit completed pages while/);
 const button={dataset:{jobOpen:job.id},hasAttribute:name=>name==='data-job-open'};
 await f.listeners.get('click')({target:{closest:()=>button}});
 assert.equal(f.opened.length,1);assert.equal(f.opened[0][0],job.bookId);assert.ok(f.calls.every(call=>call.method==='GET'));
 job.completedImages=0;await f.listeners.get('click')({target:{closest:()=>button}});assert.equal(f.opened.length,1,'wait for a finished illustration before opening active production');
});
