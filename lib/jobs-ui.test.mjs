import test from 'node:test';
import assert from 'node:assert/strict';
import {jobPresentation,resumeJobInput,creationPlan,creationStepper,checkpointInput,bookEntryTab,createJobDesk} from '../public/jobs-ui.js';
test('job presentation separates active work from review and completed states',()=>{
 for(const status of ['queued','running','pausing'])assert.equal(jobPresentation({status}).active,true);
 for(const status of ['paused','interrupted','failed','blocked','limit_reached'])assert.equal(jobPresentation({status}).canResume,true);
 assert.equal(jobPresentation({status:'complete'}).canResume,false);
});

test('guided creation defaults to14 full or2 foundation requests and keeps custom caps explicit',()=>{
 assert.deepEqual(creationPlan(),{workflow:'guided',mode:'book',scope:'book',quality:'draft',requestLimit:14,paid:true});
 assert.equal(creationPlan({mode:'foundation'}).requestLimit,2);assert.equal(creationPlan({mode:'foundation',requestLimit:5}).requestLimit,5);
 assert.equal(creationPlan({mode:'outline',durableJobs:false}).paid,false);assert.equal(creationPlan({mode:'outline'}).requestLimit,0);
 assert.throws(()=>creationPlan({durableJobs:false}),/local studio/);assert.equal(creationPlan({workflow:'automatic',durableJobs:false}).paid,true);
 for(const requestLimit of [0,-1,2.5,51,'word'])assert.throws(()=>creationPlan({requestLimit}),/whole-number/);
});

test('job checkpoints open their review stage and cannot be advanced by generic resume controls',()=>{
 const story={status:'paused',workflow:'guided',stage:'review_manuscript',checkpoint:{kind:'manuscript',revision:2,referenceFile:null}};
 const p=jobPresentation(story);assert.equal(p.canApprove,true);assert.equal(p.canResume,false);assert.equal(p.tab,'manuscript');assert.equal(p.stage,1);assert.equal(p.label,'Review your story');
 const characters=jobPresentation({...story,stage:'review_characters',checkpoint:{kind:'characters',revision:3,referenceFile:'cast.png'}});assert.equal(characters.tab,'characters');assert.equal(characters.stage,2);
 const finished=jobPresentation({status:'complete',scope:'book',completedImages:12});assert.equal(finished.tab,'storyboard');assert.equal(finished.stage,4);
 const foundation=jobPresentation({status:'complete',scope:'foundation'});assert.equal(foundation.tab,'characters');assert.equal(foundation.stage,2);
 assert.equal(bookEntryTab({mode:'outline'}),'manuscript');assert.equal(bookEntryTab({mode:'ai',characterSheet:{},scenes:[]}),'characters');assert.equal(bookEntryTab({mode:'ai',characterSheet:{},scenes:Array.from({length:12},()=>({image:{}}))}),'storyboard');
 assert.match(creationStepper(1),/aria-current="step"/);assert.match(creationStepper(1),/Layout & review/);
});

test('checkpoint approval is bound to exact revision, kind and reference with no inferred approval',()=>{
 const checkpoint={kind:'characters',revision:7,referenceFile:'cast.png'},job={status:'paused',active:false,checkpoint};
 assert.deepEqual(checkpointInput(job,{...checkpoint}),{approval:checkpoint});
 for(const expected of [undefined,{...checkpoint,revision:6},{...checkpoint,kind:'manuscript'},{...checkpoint,referenceFile:'old.png'}])assert.throws(()=>checkpointInput(job,expected),/changed/);
 assert.throws(()=>checkpointInput({...job,status:'running',active:true},checkpoint),/not waiting/);
});

test('job desk opens contextual editor, refreshes exact checkpoints and rejects changed approval without a resume POST',async()=>{
 const previousDocument=globalThis.document,events=new Map(),banner={hidden:false,innerHTML:''};
 globalThis.document={querySelector:selector=>selector==='#job-progress'?banner:null,addEventListener:(event,fn)=>events.set(event,fn)};
 const original={id:'job-fixture',bookId:'book-fixture',title:'Test book',workflow:'guided',status:'paused',active:false,stage:'review_manuscript',scope:'book',bookReady:true,requestLimit:14,requestsUsed:1,checkpoint:{kind:'manuscript',revision:1,referenceFile:null}};
 let job=structuredClone(original),resumePosts=0,opened=null;const calls=[];
 const api=async(url,method='GET',body)=>{calls.push({url,method,body});if(url==='/api/jobs')return method==='POST'?job:[job];if(url==='/api/jobs/job-fixture'&&method==='GET')return job;if(url==='/api/jobs/job-fixture/resume'){resumePosts++;assert.deepEqual(body,{approval:{kind:'manuscript',revision:1,referenceFile:null}});job={...job,checkpoint:null,status:'queued',active:true};return job;}throw new Error('Unexpected API request');};
 try{
  const desk=createJobDesk({api,toast:()=>{},openBook:async(id,options)=>opened={id,options},onBooksChanged:async()=>{},isJobsView:()=>false,navigate:()=>{}});
  await desk.start({options:{title:'Test book'},quality:'draft',scope:'book',workflow:'guided',requestLimit:14});assert.equal(calls[0].body.workflow,'guided');assert.ok(calls[0].body.clientRequestId);
  const button={dataset:{jobOpen:job.id},hasAttribute:name=>name==='data-job-open'};await events.get('click')({target:{closest:()=>button}});assert.equal(opened.options.tab,'manuscript');assert.deepEqual(opened.options.job.checkpoint,original.checkpoint);
  job={...job,checkpoint:{...job.checkpoint,revision:2}};await assert.rejects(desk.approve(job.id,{checkpoint:original.checkpoint}),/changed/);assert.equal(resumePosts,0);
  await assert.rejects(desk.approve(job.id,{bookId:job.bookId,revision:1,kind:'manuscript'}),/changed/);assert.equal(resumePosts,0);
  job=structuredClone(original);const updated=await desk.approve(job.id,{bookId:job.bookId,revision:1,kind:'manuscript'});assert.equal(updated.status,'queued');assert.equal(resumePosts,1);
 }finally{globalThis.document=previousDocument;}
});
test('resume requires deliberate uncertain-outcome approval and never lowers the job cap',()=>{
 const job={requestLimit:14,requestsUsed:7,requiresRetryConfirmation:true};
 assert.throws(()=>resumeJobInput(job,14,false),/authorize/);
 assert.throws(()=>resumeJobInput(job,13,true),/whole-number/);
 assert.throws(()=>resumeJobInput(job,51,true),/whole-number/);
 assert.deepEqual(resumeJobInput(job,15,true),{requestLimit:15,confirmRetry:true});
 assert.deepEqual(resumeJobInput({...job,requiresRetryConfirmation:false},14,false),{requestLimit:14});
});
