import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options} from './core.mjs';
import {createEditorialDraft,validateEditorial,SOURCE_FIELDS,SCENE_FIELDS,editorialPromptContext} from './editorial.mjs';
import {updateEditorialField,storyReviewFlags,storyReviewFlagsHtml,storyBoardHtml,mountStoryReview} from '../public/story-review.js';
import {compareBooks} from '../public/editor-review.js';
import {suggestText} from './openai.mjs';

const book=(collection='tanakh')=>makeBook(options({storyId:collection+'-ruth',age:'3-5',style:'Soft watercolor',layout:'facing',mode:'ai'}));

test('editorial drafts distinguish existing manuscript from source and editable scene intentions',()=>{
 const b=book();b.storyCraft={scenePurposes:['Introduce the choice']};const original=structuredClone(b),draft=createEditorialDraft(b);
 assert.equal(draft.sourcePacket.references,b.reference);assert.equal(draft.sourcePacket.sourceNotes,'');assert.equal(draft.scenes[0].purpose,'Introduce the choice');assert.equal(draft.scenes.length,12);assert.deepEqual(b,original);
 updateEditorialField(b,{group:'sourcePacket',key:'sourceNotes',value:'Edition and licensed notes to review.'});updateEditorialField(b,{group:'scene',sceneIndex:2,key:'purpose',value:'Ruth makes a choice that changes the next scene.'});
 const {editorial,...unchanged}=b;assert.deepEqual(unchanged,original);assert.equal(editorial.scenes[2].purpose,'Ruth makes a choice that changes the next scene.');assert.equal(editorial.collection,'tanakh');assert.equal(compareBooks(b,original).bookChanges.includes('editorial'),true);
});

test('schema enforces every field bound, collection separation and scene identity while dropping unknown fields',()=>{
 const b=book(),draft=createEditorialDraft(b);draft.unknown='not persisted';draft.sourcePacket.unknown='not persisted';draft.scenes[0].unknown='not persisted';
 const normalized=validateEditorial(draft,b);assert.equal(normalized.unknown,undefined);assert.equal(normalized.sourcePacket.unknown,undefined);assert.equal(normalized.scenes[0].unknown,undefined);
 for(const [group,schema] of [['sourcePacket',SOURCE_FIELDS],['scene',SCENE_FIELDS]])for(const [key,rule] of Object.entries(schema)){
  const candidate=structuredClone(normalized),fields=group==='sourcePacket'?candidate.sourcePacket:candidate.scenes[0];fields[key]=rule.options?Object.keys(rule.options)[0]:'x'.repeat(rule.max);assert.doesNotThrow(()=>validateEditorial(candidate,b));if(rule.options){fields[key]='unknown';assert.throws(()=>validateEditorial(candidate,b),/supported story beat/);}fields[key]='x'.repeat(rule.max+1);assert.throws(()=>validateEditorial(candidate,b),/at most/);fields[key]=null;assert.throws(()=>validateEditorial(candidate,b),/must be text/);
 }
 assert.throws(()=>validateEditorial({...normalized,collection:'christian'},b),/collection/);assert.throws(()=>validateEditorial({...normalized,scenes:normalized.scenes.slice(1)},b),/every scene/);
 const outOfOrder=structuredClone(normalized);outOfOrder.scenes[0].index=2;assert.throws(()=>validateEditorial(outOfOrder,b),/scene order/);
 assert.throws(()=>updateEditorialField(b,{group:'scene',key:'purpose',sceneIndex:99,value:'bad'}),/scene/);assert.equal(b.editorial,undefined);
 const other=book('christian');updateEditorialField(other,{group:'sourcePacket',key:'traditionGuardrails',value:'Label Christian reflection separately from source dialogue.'});assert.equal(other.editorial.collection,'christian');assert.equal(b.editorial,undefined);
});

test('source board escapes every field and stages input without saving, requesting AI or altering prose',()=>{
 const b=book(),unsafe='</textarea><script>alert("x")</script>';updateEditorialField(b,{group:'sourcePacket',key:'sourceNotes',value:unsafe});updateEditorialField(b,{group:'scene',key:'sourceSupport',value:unsafe});b.scenes[0].text=unsafe;
 const html=storyBoardHtml(b);assert.ok(!html.includes('<script>'));assert.match(html,/&lt;\/textarea&gt;/);assert.match(html,/maxlength="12000"/);assert.match(html,/not replace the manuscript/);assert.match(html,/Human editors/);
 const before=JSON.stringify(b.scenes),events={},status={textContent:''};let changes=0,refreshes=0;
 const container={innerHTML:'',addEventListener:(type,fn)=>events[type]=fn,removeEventListener:type=>delete events[type],querySelector:()=>status};
 const dispose=mountStoryReview(container,{getBook:()=>b,onDraftChange:()=>changes++,onReviewChange:()=>refreshes++});assert.equal(changes,0);
 let stopped=false;events.input({target:{dataset:{storyGroup:'scene',storyKey:'emotion'},value:'Uncertain, then reassured by an action.'},stopPropagation(){stopped=true;}});
 assert.equal(changes,1);assert.equal(refreshes,1);assert.equal(stopped,true);assert.equal(b.editorial.scenes[0].emotion,'Uncertain, then reassured by an action.');assert.equal(JSON.stringify(b.scenes),before);assert.match(status.textContent,/Save changes/);
 dispose();assert.deepEqual(Object.keys(events),[]);
});

test('craft flags report observable matches and missing intentions without claiming quality scores',()=>{
 const b=book();b.editorial=createEditorialDraft(b);b.scenes.forEach(s=>s.text='A child looks up and takes another small step.');b.scenes[0].text='Always remember to help. '+Array(90).fill('word').join(' ');b.scenes[1].text='Always remember to listen.';b.editorial.scenes[0].purpose='A choice changes the plan';b.editorial.scenes[1].purpose='A choice changes the plan';
 const flags=storyReviewFlags(b);assert.ok(flags.some(f=>f.kind==='pacing'&&f.scene===1));assert.ok(flags.some(f=>f.kind==='repeated-moral'&&f.scenes.join(',')==='1,2'));assert.ok(flags.some(f=>f.kind==='causality'&&f.scenes?.join(',')==='1,2'));assert.ok(flags.some(f=>f.kind==='page-turn'&&f.scene===1));
 const html=storyReviewFlagsHtml(b);assert.match(html,/no quality score/);assert.match(html,/phrase match/);assert.match(html,/does not prove/);assert.equal(Object.hasOwn(flags,'score'),false);
});

test('explicit rewriting uses only this collection and selected scene board context in one proposal request',async()=>{
 const b=book();b.editorial=createEditorialDraft(b);b.editorial.sourcePacket.sourceNotes='Publisher-approved Ruth source notes: verify the attribution before release.';b.editorial.sourcePacket.voice='Warm, concrete language with gentle pauses.';b.editorial.scenes[0].sourceSupport='Check Ruth 1 before describing the departure.';b.editorial.scenes[0].pageTurn='A choice awaits in the next scene.';b.editorial.scenes[1].sourceSupport='OTHER_SCENE_PRIVATE_DIRECTION';
 const context=editorialPromptContext(b,b.scenes[0]);assert.match(context,/not independently verified/);assert.match(context,/Warm, concrete language/);assert.ok(!context.includes('OTHER_SCENE_PRIVATE_DIRECTION'));
 const original=JSON.stringify(b),previous=globalThis.fetch;let calls=0;
 globalThis.fetch=async(url,init)=>{calls++;const payload=JSON.parse(init.body),prompt=payload.input[0].content[0].text;assert.match(prompt,/Check Ruth 1/);assert.match(prompt,/fixed collection policy/);assert.match(prompt,/do not invent evidence or citations/);assert.match(prompt,/never describe them as verified/);return new Response(JSON.stringify({status:'completed',model:'offline-test',output:[{content:[{type:'output_text',text:'Ruth walked with Naomi.'}]}]}));};
 try{const result=await suggestText(b,'offline-test-key','sceneText',b.scenes[0],b.scenes[0].text,null,'Make this flow more gently');assert.equal(result.suggestion,'Ruth walked with Naomi.');assert.equal(calls,1);assert.equal(JSON.stringify(b),original);b.editorial.collection='christian';await assert.rejects(suggestText(b,'offline-test-key','sceneText',b.scenes[0],b.scenes[0].text,null,'Make this flow more gently'),/collection/);assert.equal(calls,1);}finally{globalThis.fetch=previous;}
});
