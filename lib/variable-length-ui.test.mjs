import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import * as length from '../public/book-length.js';
import {creationPlan,jobPresentation,bookEntryTab,createJobDesk} from '../public/jobs-ui.js';
import {formatFields,readFormatFields} from '../public/book-settings.js';
import {options,makeBook,preflight} from './core.mjs';
import {physicalPages,pagePlan} from '../public/page-model.js';
import {pageSequence,applyPageOperation,pageSequenceWarnings} from '../public/page-sequence.js';
import {applyLayoutPreset,planLayoutChange} from '../public/layout-presets.js';
import {applyReferenceStyle,referenceStyleWritingTargets} from '../public/reference-styles.js';
import {mountPageManager} from '../public/page-manager.js';
import {mountAlternateTakes} from '../public/alternate-takes.js';
import {renderWritingPipeline} from '../public/writing-pipeline-ui.js';
import {manuscriptReviewHtml} from '../public/manuscript-review-ui.js';
import {produceBook} from '../public/production.js';

const app=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
const fragment=app.slice(app.indexOf('const creationDrafts='),app.indexOf('function studio()'));
const line=prefix=>app.split(/\r?\n/).find(value=>value.startsWith(prefix));
const story={id:'tanakh-ruth',title:'Ruth',collection:'tanakh',reference:'Ruth 1–4'};
const escape=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
function creationFixture(){
 const values={sceneCount:'28',layout:'overlay',workflow:'guided',mode:'book',writingMode:'polished',quality:'draft',requestLimit:'33',title:'Ruth',age:'3-5',style:'Soft watercolor'},calls=[],listeners=new Map(),nodes=new Map();
 const format={binding:'paperback',market:'us',width:'8.5',height:'8.5',ink:'premium color',paper:'white',bleed:'true'};
 const cap={value:'33',dataset:{customCap:'false'}},genericStyle={hidden:false},styleNote={hidden:true},settings={open:false};
 const field=name=>name==='requestLimit'?cap:{get value(){return values[name];},set value(value){values[name]=value;},options:name==='layout'?['facing','overlay','single'].map(value=>({value,textContent:''})):[]};
 const form={dataset:{creationStory:story.id},querySelector(selector){if(selector.includes('format-'))return {value:format[selector.match(/format-([a-z]+)/)?.[1]]};if(selector.startsWith('[name='))return field(selector.match(/name=([^\]]+)/)[1]);if(selector==='[data-creation-reference]')return {hidden:true};if(selector==='[data-generic-style]')return genericStyle;if(selector==='[data-reference-style-note]')return styleNote;if(selector==='.creation-settings')return settings;return null;},querySelectorAll:()=>[],addEventListener:(type,fn)=>listeners.set(type,fn)};
 const $=selector=>{if(selector==='#generate-form')return form;if(selector.startsWith('#generate-form [name='))return field(selector.match(/name=([^\]]+)/)[1]);if(!nodes.has(selector))nodes.set(selector,{textContent:'',disabled:false});return nodes.get(selector);};
 class FormValues{constructor(){values.requestLimit=cap.value;}get(name){return values[name]??null;}*[Symbol.iterator](){yield*Object.entries(values);}}
 const context=vm.createContext({...length,health:{durableJobs:true,aiConfigured:true},formatFields,readFormatFields,collections:{tanakh:{name:'Tanakh'}},esc:escape,FormData:FormValues,$,creationPlan,selected:story.id,productionState:{busy:false},view:'library',startAutomaticBook:async input=>calls.push(input),toast:message=>{throw new Error(message);}});
 vm.runInContext(fragment+';globalThis.ui={creationForm,creationDrafts,creationBriefSignature,syncCreationForm};',context);
 for(const type of ['change','submit'])vm.runInContext(line(`$('#generate-form').addEventListener('${type}',`),context);
 return {ui:context.ui,context,form,values,cap,calls,listeners,nodes,genericStyle,styleNote,settings};
}
const fixture=(sceneCount=28,layout='overlay')=>makeBook(options({storyId:story.id,sceneCount,layout,mode:'outline',age:'3-5',style:'Soft watercolor'}));

test('creation offers every 8–32 scene count and shows actual interior pages separately from the example length',()=>{
 const f=creationFixture();f.ui.creationDrafts.set(story.id,{sceneCount:'28',layout:'overlay'});
 const html=f.ui.creationForm(story),select=html.match(/<select name="sceneCount"[^>]*>([\s\S]*?)<\/select>/)[1];
 assert.equal([...select.matchAll(/<option /g)].length,25);assert.match(select,/value="28" selected>28 scenes · example story length/);assert.match(html,/Artwork on every story page · 40 pages/);assert.match(html,/Facing text \+ art · 64 pages/);assert.match(html,/Single-sided, blank backs · 64 pages/);assert.match(html,/value="33" data-custom-cap="false"/);
 assert.match(html,/does not recreate the example’s combined 29-page file/);assert.doesNotMatch(html,/Explore the blueprint/);
 f.ui.syncCreationForm();assert.match(f.nodes.get('#creation-length-help').textContent,/28 story scenes → 40 interior pages/);assert.match(f.nodes.get('#creation-cost').textContent,/Paid AI generation/);assert.doesNotMatch(f.nodes.get('#creation-cost').textContent,/33 requests/);
 assert.notEqual(f.ui.creationBriefSignature({sceneCount:'12'}),f.ui.creationBriefSignature({sceneCount:'28'}),'changing story length cannot navigate to an earlier brief context');
});

test('actual change and submit handlers keep 28 scenes and dynamic caps, preserving deliberate custom limits',async()=>{
 const f=creationFixture();f.cap.value='17';f.listeners.get('change')({target:{name:'sceneCount'}});assert.equal(f.cap.value,'33');
 f.values.mode='foundation';f.listeners.get('change')({target:{name:'mode'}});assert.equal(f.cap.value,'5');
 f.values.writingMode='standard';f.listeners.get('change')({target:{name:'writingMode'}});assert.equal(f.cap.value,'2');
 f.values.mode='book';f.values.writingMode='polished';f.listeners.get('change')({target:{name:'mode'}});assert.equal(f.cap.value,'33');
 f.cap.dataset.customCap='true';f.cap.value='9';f.values.sceneCount='32';f.listeners.get('change')({target:{name:'sceneCount'}});assert.equal(f.cap.value,'9');
 f.cap.dataset.customCap='false';f.values.sceneCount='28';f.listeners.get('change')({target:{name:'sceneCount'}});await f.listeners.get('submit')({currentTarget:f.form,preventDefault(){}});
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].options.sceneCount,28);assert.equal(f.calls[0].requestLimit,33);assert.equal(f.calls[0].options.layout,'overlay');
 for(const count of [7,33,28.5])assert.throws(()=>creationPlan({sceneCount:count}),/8 to 32/);
 assert.equal(creationPlan({sceneCount:28,writingMode:'polished'}).requestLimit,33);assert.equal(creationPlan({sceneCount:28,writingMode:'polished',mode:'foundation'}).requestLimit,5);
});

test('reference preset hides the generic style without clearing it or the chosen spending limit',async()=>{
 const f=creationFixture();f.values.style='Warm gouache';f.cap.value='9';f.cap.dataset.customCap='true';
 f.values.referenceStyle='playground-picturebook';f.listeners.get('change')({target:{name:'referenceStyle'}});
 assert.equal(f.genericStyle.hidden,true);assert.equal(f.styleNote.hidden,false);assert.equal(f.values.style,'Warm gouache');assert.equal(f.cap.value,'9');
 const selected=f.ui.creationForm(story);assert.match(selected,/<div data-generic-style hidden>/);assert.match(selected,/value="Warm gouache" selected/);assert.match(selected,/Visual style comes from your selected reference preset/);
 f.settings.open=true;f.ui.syncCreationForm();f.listeners.get('change')({target:{name:'workflow'}});assert.equal(f.cap.value,'9');assert.match(f.ui.creationForm(story),/value="9" data-custom-cap="true"/);
 f.values.referenceStyle='';f.listeners.get('change')({target:{name:'referenceStyle'}});assert.equal(f.genericStyle.hidden,false);assert.equal(f.styleNote.hidden,true);assert.equal(f.values.style,'Warm gouache');assert.equal(f.cap.value,'9');
 await f.listeners.get('submit')({currentTarget:f.form,preventDefault(){}});assert.equal(f.calls[0].options.style,'Warm gouache');assert.equal(f.calls[0].options.referenceStyle,undefined);assert.equal(f.calls[0].requestLimit,9);
});

test('all variable-length layouts compile their real physical graph and preserve manuscript assets when converting',()=>{
 for(const count of [8,12,21,28,32])for(const layout of ['overlay','facing','single']){
  const book=fixture(count,layout),expected=length.defaultPhysicalPageCount(layout,count),pages=physicalPages(book);
  assert.equal(book.scenes.length,count);assert.equal(book.format.pages,expected);assert.equal(pages.length,expected);assert.equal(new Set(pages.map(page=>page.id)).size,expected);
  assert.equal(pages.filter(page=>page.sceneIndex===count-1).length,layout==='facing'?2:1);assert.equal(pagePlan(book).pages.length,expected);
  const roundtrip=JSON.parse(JSON.stringify(book));assert.deepEqual(pagePlan(roundtrip),pagePlan(book));
  for(const target of ['overlay','facing','single']){const converted=applyLayoutPreset(book,target);assert.equal(converted.format.pages,physicalPages(converted).length);assert.equal(planLayoutChange(book,target).pages,length.defaultPhysicalPageCount(target,count));assert.deepEqual(converted.scenes.map(s=>s.text),book.scenes.map(s=>s.text));}
 }
 const odd=fixture(21);assert.equal(odd.format.pages,33);assert.match(pageSequenceWarnings(odd).join(' '),/odd page count/);assert.ok(preflight(odd).checks.some(check=>check.status==='blocked'&&/even|odd/i.test(check.detail)),'odd interiors remain editable but fail print checks');
 const count=28,book=fixture(count);book.scenes[count-1].image={file:'last-scene.png',url:'/assets/last-scene.png',width:2640,height:2640};
 const custom=applyPageOperation(book,{type:'add',kind:'composed',imageScene:28,text:'Independent closing page.'},{idFactory:()=> 'independent-ending'}),styled=applyReferenceStyle(custom,'playground-picturebook',{variant:'alternating'});
 assert.equal(styled.format.pages,41);assert.deepEqual(styled.pageSequence,custom.pageSequence);assert.equal(physicalPages(styled).at(-1).image.file,'last-scene.png');assert.equal(styled.scenes[27].image.file,'last-scene.png');
 assert.equal(referenceStyleWritingTargets({sceneCount:28,referenceStyle:{id:'playground-picturebook'}}).length,28);
});

test('page manager and alternatives expose the last scene without truncating it to 12',async()=>{
 const book=fixture(28),container={innerHTML:'',addEventListener(){},removeEventListener(){},querySelector:()=>null},noop=()=>{};
 const manager=mountPageManager(container,{getBook:()=>book,onChange:noop,onEditPage:noop,onOpenPage:noop});assert.match(container.innerHTML,/value="28">Scene 28/);assert.match(container.innerHTML,/Scene 28 · Artwork/);manager();
 const stop=mountAlternateTakes(container,{getBook:()=>book,getSceneIndex:()=>27,api:async()=>({takes:[]}),toast:noop,runOperation:noop,onBookUpdated:noop});await Promise.resolve();assert.match(container.innerHTML,/value="28" selected>Scene 28 · ending/);stop();
});

test('28-scene editorial evidence and review copy remain visible, including opinions about the ending',()=>{
 const book=fixture(28),scenes=book.scenes.map(s=>({index:s.index,text:s.text,event:'Beat '+s.index}));
 book.writingPipeline={version:1,mode:'polished',plan:{scenes,sourceCautions:[]},draft:{scenes},critique:{summary:'Ending review',rubric:{causalFlow:{rating:'needs_work',evidence:'Scene 28 earns its ending.'}},targets:[{sceneIndex:28,reason:'Clarify payoff',direction:'Keep the final choice concrete.'}],factsToVerify:[]},revision:{summary:'Ending revised',scenes:[{index:28,reason:'Clarified the payoff.'}]}};
 const html=renderWritingPipeline(book);assert.match(html,/CONNECTED WRITING · SAVED EVIDENCE/);assert.match(html,/Scene 28/);assert.match(html,/Revision suggested/);assert.match(html,/Scene 28 earns its ending/);assert.doesNotMatch(html,/record is incomplete/);
 const review=manuscriptReviewHtml(book,{checking:true});assert.match(review,/all 28 saved scenes/);assert.match(review,/Reading all 28 scenes/);
});

test('job progress uses 28 illustrations and Brief opens only its saved settings without a paid action',async()=>{
 const prior=globalThis.document,priorStorage=globalThis.sessionStorage,events=[],views=[],banner={innerHTML:'',hidden:false},list={innerHTML:'',querySelectorAll:()=>[],contains:()=>false},brief={open:false,scrollIntoView(){},querySelector:()=>({focus(){}})};let jobsView=true;
 const job={id:'exact-job',bookId:'exact-book',title:'Saved long book',status:'limit_reached',scope:'book',stage:'illustration',totalImages:28,completedImages:17,requestLimit:33,requestsUsed:33,options:{sceneCount:28,layout:'overlay',age:'3-5',storyDirection:'Quiet <courage>'}};
 globalThis.document={querySelector:selector=>selector==='#job-progress'?banner:selector==='#job-list'?list:selector==='[data-job-brief="exact-job"]'?brief:null,addEventListener(){}};globalThis.sessionStorage={getItem:()=>null};
 try{
  const desk=createJobDesk({api:async(url,method='GET')=>{events.push({url,method});return url==='/api/jobs'?[job]:job;},toast:()=>{},openBook:()=>{throw new Error('Brief cannot open a different editor.');},onBooksChanged:()=>{},isJobsView:()=>jobsView,navigate:view=>views.push(view)});
  await desk.refresh();assert.equal(jobPresentation(job).totalImages,28);assert.equal(banner.hidden,true);jobsView=false;desk.syncBanner();assert.match(banner.innerHTML,/17 \/ 28 illustrations saved/);assert.doesNotMatch(banner.innerHTML,/AI requests used/);assert.match(list.innerHTML,/progress max="28" value="17"/);assert.match(list.innerHTML,/data-job-request-settings open/);assert.match(list.innerHTML,/Quiet &lt;courage&gt;/);
  await desk.navigateStage(job.id,0);assert.equal(brief.open,true);assert.deepEqual(views,['jobs']);assert.ok(events.every(event=>event.method==='GET'));assert.equal(events.at(-1).url,'/api/jobs/exact-job');
 }finally{globalThis.document=prior;globalThis.sessionStorage=priorStorage;}
});

test('fallback production reports and completes all 28 saved scenes, retaining completed art',async()=>{
 let book=fixture(28);book.mode='ai';book.characterSheet={file:'cast.png'};book.scenes[0].image={file:'keep.png',reference:'cast.png'};const progress=[],posts=[];
 const api=async(url,method='GET',body)=>{if(method==='POST'){posts.push(body.scene);book.scenes[body.scene-1].image={file:'scene-'+body.scene+'.png',reference:'cast.png'};book.revision++;}return structuredClone(book);};
 const result=await produceBook({bookId:book.id,api,onProgress:event=>progress.push(event)});assert.equal(result.status,'complete');assert.equal(posts.length,27);assert.equal(posts.at(-1),28);assert.equal(result.book.scenes[0].image.file,'keep.png');assert.ok(progress.every(event=>event.totalImages===28));assert.equal(bookEntryTab(result.book),'storyboard');
});

