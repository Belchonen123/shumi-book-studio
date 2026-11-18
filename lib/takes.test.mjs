import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options} from './core.mjs';
import {createTake,applyTake,summarizeTakes} from './takes.mjs';
const book=()=>makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'overlay'}));
const request=b=>({revision:b.revision,scene:1,kind:'text',instruction:'Try a more concrete opening.'});
test('alternate text is staged without mutation; explicit choices preserve layout and allow comparison with the original',()=>{
 const b=book(),before=structuredClone(b),take=createTake(b,request(b),'Ruth stayed beside Naomi.'),second=createTake(b,request(b),'Together, Ruth and Naomi began their journey.'),records=[take,second];assert.deepEqual(b,before);
 const chosen=applyTake(b,records,take.id,{revision:b.revision,choice:'candidate'});assert.equal(chosen.scenes[0].text,take.value);assert.equal(chosen.scenes[0].design.layers[0].text,take.value);assert.equal(chosen.scenes[0].design.layers[0].x,b.scenes[0].design.layers[0].x);assert.equal(chosen.revision,b.revision+1);assert.equal(chosen.checks.editorial,false);
 const other=applyTake(chosen,records,second.id,{revision:chosen.revision,choice:'candidate'});assert.equal(other.scenes[0].text,second.value);
 const restored=applyTake(other,records,take.id,{revision:other.revision,choice:'original'});assert.equal(restored.scenes[0].text,b.scenes[0].text);assert.equal(records.length,2);
});
test('manual scene edits, changed creative direction, stale revisions and locked text cannot be overwritten by old takes',()=>{
 const b=book(),take=createTake(b,request(b),'Ruth stayed beside Naomi.');b.scenes[0].text='A new editorial change.';assert.equal(summarizeTakes(b,[take]).takes[0].canApply,false);assert.throws(()=>applyTake(b,[take],take.id,{revision:b.revision,choice:'candidate'}),/changed/);
 const c=book(),t=createTake(c,request(c),'Ruth stayed.');c.characterGuide+=' Changed.';assert.throws(()=>applyTake(c,[t],t.id,{revision:c.revision,choice:'candidate'}),/changed/);
 const d=book(),v=createTake(d,request(d),'Ruth stayed.');assert.throws(()=>applyTake(d,[v],v.id,{revision:0,choice:'candidate'}),/changed/);d.scenes[0].design.layers[0].locked=true;assert.throws(()=>applyTake(d,[v],v.id,{revision:d.revision,choice:'candidate'}),/Unlock/);
});
test('illustration alternatives preserve old assets and reference identity while rejecting invalid requests',()=>{
 const b=book();b.characterSheet={file:'reference.png'};b.scenes[0].image={file:'old.png',url:'/assets/old.png',width:1024,height:1024};const value={file:'new.png',url:'/assets/new.png',width:1024,height:1024,reference:'reference.png'};
 const t=createTake(b,{revision:b.revision,scene:1,kind:'image',instruction:'Try a wider scene.'},value),chosen=applyTake(b,[t],t.id,{revision:b.revision,choice:'candidate'});assert.equal(chosen.scenes[0].imageHistory[0].file,'old.png');assert.equal(chosen.scenes[0].image.file,'new.png');assert.deepEqual(chosen.scenes[0].design,b.scenes[0].design);
 chosen.characterSheet.file='different.png';assert.throws(()=>applyTake(chosen,[t],t.id,{revision:chosen.revision,choice:'original'}),/changed/);assert.throws(()=>createTake(b,{revision:b.revision,scene:1,kind:'text',instruction:'Try'},''),/empty/);
});
test('image takes become historical when generation-relevant text placement changes',()=>{
 const b=book();b.characterSheet={file:'reference.png'};const t=createTake(b,{revision:b.revision,scene:1,kind:'image',instruction:'Use a wide composition.'},{file:'new.png',url:'/assets/new.png',width:1024,height:1024});b.scenes[0].design.layers[0].y+=30;assert.equal(summarizeTakes(b,[t]).takes[0].canApply,false);
});
test('restoring unchanged originals restores their provenance without erasing unrelated new AI content',()=>{
 const b=book();b.provenance.text='Human-authored manuscript';const t=createTake(b,request(b),'Ruth stayed beside Naomi.'),chosen=applyTake(b,[t],t.id,{revision:b.revision,choice:'candidate'}),restored=applyTake(chosen,[t],t.id,{revision:chosen.revision,choice:'original'});assert.equal(restored.provenance.text,'Human-authored manuscript');
 chosen.scenes[6].text='Another new AI-generated scene.';const mixed=applyTake(chosen,[t],t.id,{revision:chosen.revision,choice:'original'});assert.match(mixed.provenance.text,/AI-generated/);
});
