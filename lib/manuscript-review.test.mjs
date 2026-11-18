import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options} from './core.mjs';
import {reviewManuscript,illustrationDirection} from './openai.mjs';
import {createEditorialDraft,editorialPromptContext,validateEditorial} from './editorial.mjs';
import {sceneRepetition,storyReviewFlags} from '../public/story-review.js';
import {mountManuscriptReview,manuscriptReviewIsCurrent,manuscriptReviewHtml} from '../public/manuscript-review-ui.js';

function book(){return makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'ai',layout:'overlay'}));}
const review=()=>({summary:'The central action is visible; some scene transitions need work.',strengths:['Scene 1 establishes a concrete action.'],issues:[{scenes:[2,3],category:'causality',priority:'high',evidence:'The next action is not connected to the previous consequence.',suggestion:'Clarify the source-supported cause linking these scenes without adding an event.'}]});
const response=value=>new Response(JSON.stringify({status:'completed',model:'offline-test',output:[{content:[{type:'output_text',text:JSON.stringify(value)}]}]}));
async function mock(fn,run){const before=globalThis.fetch;globalThis.fetch=fn;try{return await run();}finally{globalThis.fetch=before;}}

test('whole-book review sends all 12 texts and source labels without truncation in one read-only request',async()=>{
 const b=book();b.editorial=createEditorialDraft(b);b.editorial.sourcePacket.houseStyle='HOUSE_STYLE_MARKER';b.storyCraft={storyPromise:'CRAFT_MARKER',emotionalArc:'Uncertainty to care.',readAloudNotes:'Natural pauses.',scenePurposes:Array.from({length:12},(_,i)=>'Purpose '+i)};
 b.scenes.forEach((scene,i)=>{scene.text='SCENE_'+(i+1)+'_START '+('word '.repeat(450))+' SCENE_'+(i+1)+'_END';scene.source='SOURCE_'+(i+1)+' '+('reference '.repeat(100));});const original=JSON.stringify(b);let calls=0;
 await mock(async(url,init)=>{calls++;assert.ok(url.endsWith('/responses'));const payload=JSON.parse(init.body);assert.equal(payload.model,'gpt-4.1-mini');assert.equal(payload.store,false);for(const scene of b.scenes){assert.ok(payload.input.includes(JSON.stringify(scene.text)));assert.ok(payload.input.includes(JSON.stringify(scene.source)));}assert.match(payload.input,/HOUSE_STYLE_MARKER/);assert.match(payload.input,/CRAFT_MARKER/);assert.match(payload.input,/NOT independent verification/);assert.match(payload.input,/placeholder\/outline/);assert.match(payload.input,/Do not produce a quality score/);return response(review());},async()=>{const result=await reviewManuscript(b,'offline-key');assert.equal(result.issues[0].priority,'high');assert.equal(result.bookId,b.id);assert.match(result.reviewNotice,/no manuscript or artwork was changed/);});assert.equal(calls,1);assert.equal(JSON.stringify(b),original);
});

test('whole-book review validates bounded scene-specific proposals and never retries a failed request',async()=>{
 const b=book(),original=JSON.stringify(b);for(const value of [{...review(),issues:[{...review().issues[0],scenes:[13]}]},{...review(),issues:[{...review().issues[0],scenes:[2,2]}]},{...review(),issues:[{...review().issues[0],priority:'perfect'}]},{...review(),strengths:Array(6).fill('Too many')}]){let calls=0;await mock(async()=>{calls++;return response(value);},()=>assert.rejects(reviewManuscript(b,'offline-key'),/valid bounded/));assert.equal(calls,1);}
 let calls=0;await mock(async()=>{calls++;throw new Error('mock network failure');},()=>assert.rejects(reviewManuscript(b,'offline-key'),/No automatic retry/));assert.equal(calls,1);assert.equal(JSON.stringify(b),original);
 b.scenes=b.scenes.slice(0,7);await mock(async()=>{throw new Error('No provider call allowed');},()=>assert.rejects(reviewManuscript(b,'offline-key'),/8 to 32/));
});

test('mechanical repetition checks expose complete duplicate and highly overlapping scenes without grading prose',()=>{
 const b=book();b.scenes.forEach(s=>s.text='Ruth walks beside Naomi and carries the basket home.');b.scenes[1].text='RUTH walks beside Naomi, and carries the basket home!';assert.equal(sceneRepetition(b).exact[0].scenes.length,12);assert.ok(storyReviewFlags(b).some(f=>f.kind==='exact-repetition'&&f.scenes.length===12));
 b.scenes.forEach((s,i)=>s.text='Unique scene '+i);b.scenes[0].text='Ruth takes the basket down the narrow path beside the warm field and carries it carefully to the waiting family at home.';b.scenes[1].text=b.scenes[0].text.replace('warm','quiet');const near=sceneRepetition(b);assert.deepEqual(near.near[0].scenes,[1,2]);assert.ok(storyReviewFlags(b).some(f=>f.kind==='near-repetition'&&/does not measure meaning/.test(f.prompt)));
});

test('publisher house style is optional, bounded and used as style rather than evidence in prose and image contexts',()=>{
 const b=book(),draft=createEditorialDraft(b);delete draft.sourcePacket.houseStyle;assert.equal(Object.hasOwn(validateEditorial(draft,b).sourcePacket,'houseStyle'),false);b.editorial=draft;b.editorial.sourcePacket.houseStyle='Prefer concrete verbs; keep a muted green illustration palette.';assert.match(editorialPromptContext(b,b.scenes[0]),/not source evidence or rights approval/);assert.match(illustrationDirection(b,b.scenes[0]),/muted green illustration palette/);b.editorial.sourcePacket.houseStyle='x'.repeat(4001);assert.throws(()=>validateEditorial(b.editorial,b),/4000/);
});

test('whole-book UI has no automatic request, retains review through rerender, and copies only explicit current directions',async()=>{
 const b=book(),state={},events={},container={innerHTML:'',addEventListener:(type,fn)=>events[type]=fn,removeEventListener:type=>delete events[type]};let requests=0,copied='';const result={...review(),bookId:b.id,revision:b.revision,reviewNotice:'Proposal only.'},options={getBook:()=>b,state,api:async(route,method,input)=>{requests++;assert.ok(route.endsWith('/review-manuscript'));assert.deepEqual(input,{revision:b.revision});return result;},runOperation:async(label,fn)=>fn(),clipboard:{writeText:async value=>copied=value}};
 let dispose=mountManuscriptReview(container,options);assert.equal(requests,0);await events.click({target:{closest:selector=>selector==='[data-manuscript-review]'?{}:null},stopPropagation(){}});assert.equal(requests,1);dispose();dispose=mountManuscriptReview(container,options);assert.match(container.innerHTML,/central action/);assert.equal(requests,1);
 const copy=()=>events.click({target:{closest:selector=>selector==='[data-manuscript-copy]'?{dataset:{manuscriptCopy:'0'}}:null},stopPropagation(){}});await copy();assert.match(copied,/Scenes 2, 3/);assert.equal(manuscriptReviewIsCurrent(b,state),true);b.scenes[2].text+=' unsaved change';assert.equal(manuscriptReviewIsCurrent(b,state),false);copied='';await copy();assert.equal(copied,'');assert.match(manuscriptReviewHtml(b,state),/Run a new review/);result.summary='<script>alert(1)</script>';assert.ok(!manuscriptReviewHtml(b,state).includes('<script>'));dispose();
});
