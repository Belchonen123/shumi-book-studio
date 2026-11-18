import test from 'node:test';
import assert from 'node:assert/strict';
import {creationStepIntent,focusCreationBrief,bindCreationNavigation} from '../public/creation-navigation.js';
import {creationStepper,createJobDesk} from '../public/jobs-ui.js';

const current={scope:'studio',valid:true,storyId:'tanakh-ruth',contextStoryId:'tanakh-ruth',bookId:'current-book'};
test('creation stages are keyboard buttons and never implicit form submits',()=>{
 const markup=creationStepper(2,{jobId:'job-1'});
 assert.equal((markup.match(/<button type="button"/g)||[]).length,5);
 assert.equal((markup.match(/data-creation-step=/g)||[]).length,5);
 assert.equal((markup.match(/aria-current="step"/g)||[]).length,1);
 assert.equal((markup.match(/data-creation-job="job-1"/g)||[]).length,5);
 assert.match(markup,/aria-label="Go to Layout &amp; review stage"/);
});

test('before creation, every stage provides relevant in-place guidance instead of starting generation',()=>{
 for(let step=0;step<5;step++){const intent=creationStepIntent(step);assert.equal(intent.kind,'brief');assert.equal(intent.step,step);assert.ok(intent.selector);assert.ok(intent.message);assert.equal(intent.bookId,undefined);}
 assert.equal(creationStepIntent(3).expand,'.creation-settings');assert.equal(creationStepIntent(4).expand,'.creation-settings');
 for(const step of [-1,5,'bad',1.5])assert.throws(()=>creationStepIntent(step),/existing creation stage/);
});

test('only a matching explicit current brief opens its saved book; stale or unrelated contexts remain on brief',()=>{
 for(const [step,tab]of [[1,'manuscript'],[2,'characters'],[3,'design'],[4,'storyboard']])assert.deepEqual(creationStepIntent(step,current),{kind:'book',step,bookId:'current-book',tab,stageNavigation:true});
 for(const patch of [{valid:false},{valid:undefined},{storyId:'christian-ruth'},{contextStoryId:'another-story'},{scope:undefined}])assert.equal(creationStepIntent(2,{...current,...patch}).kind,'brief');
 assert.equal(creationStepIntent(0,current).kind,'brief');
 assert.equal(creationStepIntent(4,{...current,jobId:'unresolved-job'}).kind,'jobs');
});

test('active work goes to its exact desk while future guided stages open the pending checkpoint',()=>{
 for(const status of ['queued','running','pausing']){
  const job={id:'my-job',bookId:'current-book',status};const intent=creationStepIntent(4,{...current,jobId:job.id,job});assert.equal(intent.kind,'jobs');assert.equal(intent.jobId,'my-job');
 }
 const job={id:'my-job',bookId:'current-book',status:'paused',checkpoint:{kind:'manuscript',revision:2}};
 const future=creationStepIntent(3,{...current,job});assert.equal(future.kind,'book');assert.equal(future.tab,'manuscript');assert.equal(future.step,1);assert.match(future.message,/checkpoint/);assert.equal(future.approval,undefined);
 const characterJob={...job,checkpoint:{kind:'characters',revision:3}};assert.equal(creationStepIntent(4,{...current,job:characterJob}).tab,'characters');assert.equal(creationStepIntent(1,{...current,job:characterJob}).tab,'manuscript');
 const unrelated=creationStepIntent(4,{scope:'job',jobId:'desired-job',job:{id:'another-job',bookId:'wrong-book'}});assert.equal(unrelated.kind,'jobs');assert.equal(unrelated.bookId,undefined);
 assert.equal(creationStepIntent(2,{...current,job:{...job,bookId:'other-book'}}).kind,'brief');
});

function formFixture(){
 const listeners=new Map(),status={textContent:''},settings={open:false},title={value:'Unsaved title',focus(){this.focused=true;},scrollIntoView(){}},direction={value:'Keep my precise story idea.',focus(){this.focused=true;},scrollIntoView(){}},quality={value:'print',focus(){this.focused=true;},scrollIntoView(){}};
 const form={querySelector(selector){if(selector==='.creation-settings')return settings;if(selector.includes('storyDirection'))return direction;if(selector.includes('quality'))return quality;return title;}};
 const container={querySelector(selector){if(selector==='#generate-form')return form;if(selector==='[data-creation-navigation-status]')return status;return null;},querySelectorAll:()=>[],contains:()=>true,addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener:(type,fn)=>{if(listeners.get(type)===fn)listeners.delete(type);}};
 return {container,listeners,status,settings,title,direction,quality};
}
test('guidance opens relevant details and focuses controls without replacing unsaved entries',()=>{
 const f=formFixture();assert.equal(focusCreationBrief(f.container,creationStepIntent(1)),true);assert.equal(f.direction.focused,true);assert.equal(f.direction.value,'Keep my precise story idea.');
 focusCreationBrief(f.container,creationStepIntent(3));assert.equal(f.settings.open,true);assert.equal(f.quality.focused,true);assert.equal(f.quality.value,'print');assert.equal(f.title.value,'Unsaved title');assert.match(f.status.textContent,/does not start image generation/);
});

test('Characters focuses a selected reference preset and returns to the retained generic style when cleared',()=>{
 const focused=[],reference={value:'playground-picturebook',focus(){focused.push('reference');}},style={value:'Warm gouache',focus(){focused.push('style');}},status={textContent:''};
 const form={querySelector:selector=>selector==='[name="referenceStyle"]'?reference:selector==='[name="style"]'?style:null},container={querySelector:selector=>selector==='#generate-form'?form:selector==='[data-creation-navigation-status]'?status:null,querySelectorAll:()=>[]};
 focusCreationBrief(container,creationStepIntent(2));assert.deepEqual(focused,['reference']);assert.match(status.textContent,/Visual style comes from this reference preset/);assert.equal(style.value,'Warm gouache');
 reference.value='';focusCreationBrief(container,creationStepIntent(2));assert.deepEqual(focused,['reference','style']);assert.match(status.textContent,/Choose the illustration style/);assert.equal(style.value,'Warm gouache');
});

test('delegated navigation captures drafts, blocks submit, does not invoke unrelated routes and cleans up',async()=>{
 const f=formFixture(),calls=[];
 const cleanup=bindCreationNavigation(f.container,{beforeNavigate:()=>calls.push('capture'),getContext:()=>({}),onOpenBook:()=>calls.push('book'),onJobs:()=>calls.push('jobs')});
 const button={dataset:{creationStep:'1'}},event={target:{closest:()=>button},preventDefault(){calls.push('prevent');},stopPropagation(){calls.push('stop');}};
 await f.listeners.get('click')(event);assert.deepEqual(calls,['prevent','stop','capture']);assert.equal(f.direction.focused,true);assert.equal(f.direction.value,'Keep my precise story idea.');
 cleanup();assert.equal(f.listeners.has('click'),false);
});

test('delegated saved-book navigation routes exact tab once during rapid clicks',async()=>{
 const f=formFixture(),opened=[];let release;
 bindCreationNavigation(f.container,{getContext:()=>new Promise(resolve=>release=()=>resolve(current)),onOpenBook:(...args)=>opened.push(args)});
 const event={target:{closest:()=>({dataset:{creationStep:'4'}})},preventDefault(){},stopPropagation(){}};
 const first=f.listeners.get('click')(event);await Promise.resolve();const second=f.listeners.get('click')(event);release();await Promise.all([first,second]);
 assert.equal(opened.length,1);assert.equal(opened[0][0],'current-book');assert.equal(opened[0][1].tab,'storyboard');assert.equal(opened[0][1].stageNavigation,true);
});

test('job step navigation refreshes the clicked job and never calls approval, resume or provider routes',async()=>{
 const previousDocument=globalThis.document,previousStorage=globalThis.sessionStorage,calls=[],opened=[],views=[];
 globalThis.document={querySelector:()=>null,addEventListener(){}};globalThis.sessionStorage={getItem:()=>null};
 let job={id:'clicked-job',bookId:'clicked-book',status:'complete',bookReady:true};
 try{
  const desk=createJobDesk({api:async(url,method='GET')=>{calls.push({url,method});return structuredClone(job);},toast:()=>{},openBook:(...args)=>opened.push(args),navigate:value=>views.push(value),onBooksChanged:()=>{},isJobsView:()=>false});
  await desk.navigateStage('clicked-job',3);assert.equal(opened[0][0],'clicked-book');assert.equal(opened[0][1].tab,'design');
  job={...job,status:'running',active:true};await desk.navigateStage('clicked-job',4);assert.equal(opened.length,1);assert.equal(views.at(-1),'jobs');
  job={...job,id:'unrelated-job',bookId:'wrong-book'};await desk.navigateStage('clicked-job',2);assert.equal(opened.length,1);
  job={...job,id:'clicked-job',bookId:'clicked-book'};const count=calls.length;await desk.navigateStage('clicked-job',0);assert.equal(views.at(-1),'jobs');assert.equal(calls.length,count+1);
  assert.ok(calls.every(c=>c.method==='GET'&&c.url==='/api/jobs/clicked-job'));
 }finally{globalThis.document=previousDocument;globalThis.sessionStorage=previousStorage;}
});
