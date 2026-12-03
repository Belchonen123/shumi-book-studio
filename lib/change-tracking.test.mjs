import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options} from './core.mjs';
import {defaultPageSequence,emptyPageDesign} from '../public/page-sequence.js';
import {defaultCoverDesign} from '../public/cover-model.js';
import {dependencyInputSnapshot,dependencyReport,compareBookDependencies,stampAssetDependencies,validDependencyStamp,remapAssetDependencyStamp} from '../public/change-tracking.js';
import {stampCharacterAsset,stampSceneAsset,appendChangeRecord} from './change-tracking.mjs';
import {mountChangeTracking} from '../public/change-tracking-ui.js';

const at='2026-11-18T20:00:00.000Z';
const asset=(file,extra={})=>({file,url:'/assets/'+file,width:2560,height:2560,...extra});
function fixture({stamped=true}={}){
 const book=makeBook(options({storyId:'tanakh-ruth',age:'5-7',style:'Soft watercolor',mode:'outline',layout:'overlay'}));
 book.scenes.forEach((scene,index)=>{scene.text=`Unique narrative moment ${index+1}.`;scene.art=`The harvest moment ${index+1}.`;scene.source='Ruth 2:2-3';});
 book.characterSheet=asset('cast.png');
 if(stamped)book.characterSheet=stampCharacterAsset(book,book.characterSheet,{at});
 for(const scene of book.scenes){scene.image=asset(`scene-${scene.index}.png`,{reference:'cast.png'});if(stamped)scene.image=stampSceneAsset(book,scene.index,scene.image,{at});}
 book.coverDesign=defaultCoverDesign(book);book.coverDesign.image.scene=8;
 return book;
}

test('stamped inputs compare exactly without mutating art, locks or saved book',()=>{
 const book=fixture(),before=JSON.stringify(book),report=dependencyReport(book);
 assert.equal(report.characters.status,'current');assert.equal(report.summary.current,12);assert.equal(report.cover.status,'current');
 assert.deepEqual(compareBookDependencies(book,structuredClone(book)).changedFields,[]);
 assert.equal(JSON.stringify(book),before);assert.equal(report.scenes[7].usedOnCover,true);
 assert.equal(report.notice.includes('not visual approval'),true);
});

test('legacy or malformed stamps remain unknown and never receive an automatic baseline',()=>{
 const book=fixture({stamped:false});assert.equal(dependencyReport(book).summary.unknown,12);assert.equal(dependencyReport(book).characters.status,'unknown');
 book.scenes[0].image.dependencyStamp={version:1,kind:'scene',inputs:{}};assert.equal(dependencyReport(book).scenes[0].status,'unknown');
 const fresh=fixture();delete fresh.scenes[0].image.dependencyStamp.inputs.narrative;assert.equal(dependencyReport(fresh).scenes[0].status,'unknown');
 assert.equal(book.scenes[1].image.dependencyStamp,undefined);
});

test('one narrative edit affects its illustration and adjacent prompt context, not unrelated scene art',()=>{
 const book=fixture(),next=structuredClone(book);next.scenes[7].text='Ruth chose a different source-supported action.';
 const report=dependencyReport(next),impact=compareBookDependencies(book,next);
 assert.equal(report.characters.status,'stale');assert.deepEqual(report.scenes.filter(scene=>scene.status==='stale').map(scene=>scene.sceneIndex),[7,8,9]);
 assert.equal(report.scenes[0].status,'current');assert.equal(report.scenes[0].upstreamReferenceReview,true);
 assert.deepEqual(impact.affectedSceneIndices,[7,8,9]);assert.equal(impact.coverAffected,true);assert.equal(impact.automaticRegeneration,false);
 assert.deepEqual(impact.affectedPageIds.sort(),['scene-7-art','scene-8-art','scene-9-art']);
 assert.ok(impact.findings.some(item=>item.field==='scene.8.narrative'));
 assert.ok(impact.findings.some(item=>item.field==='scene.7.neighbors'));
});

test('character identity, guide and actual active style changes reach every illustration',()=>{
 for(const mutate of [book=>book.characterGuide+=' A blue shawl.',book=>book.characterSheet.file='new-cast.png',book=>book.style='Paper collage']){
  const book=fixture(),next=structuredClone(book);mutate(next);assert.equal(dependencyReport(next).summary.stale,12);assert.equal(compareBookDependencies(book,next).affectedSceneIndices.length,12);
 }
 const book=fixture();book.referenceStyle={id:'playground-picturebook',version:1,variant:'full-image'};book.styleReference=asset('style.png');
 for(const scene of book.scenes)scene.image=stampSceneAsset(book,scene.index,scene.image,{at});
 book.style='Warm gouache';assert.equal(dependencyReport(book).summary.current,12,'hidden inactive generic style is not a provider input');
 book.styleReference.file='other-style.png';assert.equal(dependencyReport(book).summary.stale,12);
});

test('only provider-used scene direction and actual text quiet zones invalidate image inputs',()=>{
 const book=fixture();book.editorial={sourcePacket:{},scenes:book.scenes.map(scene=>({index:scene.index}))};
 for(const scene of book.scenes)scene.image=stampSceneAsset(book,scene.index,scene.image,{at});
 book.editorial.scenes[2].purpose='An editorial planning note.';assert.equal(dependencyReport(book).scenes[2].status,'current');
 book.editorial.scenes[2].composition='Move the action to the left.';assert.equal(dependencyReport(book).scenes[2].status,'stale');assert.equal(dependencyReport(book).scenes[3].status,'current');
 const next=fixture(),layer=next.scenes[1].design.layers.find(layer=>layer.kind==='text'&&layer.side==='art');assert.ok(layer);layer.x+=20;
 const result=dependencyReport(next);assert.equal(result.scenes[1].status,'stale');assert.ok(result.scenes[1].changedInputs.includes('quietZones'));assert.equal(result.scenes[2].status,'current');
});

test('format and frame changes are review findings; local brightness and layer locks preserve image provenance',()=>{
 const book=fixture(),next=structuredClone(book);next.format.trim=[6,9];assert.equal(dependencyReport(next).summary.stale,12);
 const framed=structuredClone(book);framed.scenes[2].design.image.w-=30;assert.equal(dependencyReport(framed).scenes[2].status,'stale');assert.equal(dependencyReport(framed).scenes[1].status,'current');
 const adjusted=structuredClone(book);adjusted.scenes[3].design.image.brightness=1.3;adjusted.scenes[3].design.image.locked=true;
 assert.equal(dependencyReport(adjusted).scenes[3].status,'current');assert.ok(compareBookDependencies(book,adjusted).affectedPageIds.includes('scene-4-art'));assert.equal(adjusted.scenes[3].design.image.locked,true);
 const locked=structuredClone(book);locked.scenes[0].design.image.locked=true;assert.deepEqual(compareBookDependencies(book,locked).affectedPageIds,[]);
});

test('independent pages inherit the chosen visible scene artwork; cover follows its own chosen scene',()=>{
 const book=fixture();book.pageSequence=defaultPageSequence(book);const design=emptyPageDesign(book);design.image.hidden=false;design.image.opacity=1;
 book.pageSequence.push({id:'extra-art',source:'custom',title:'Independent art',design,imageScene:8});book.pageSequence.push({id:'hidden-art',source:'custom',design:{...structuredClone(design),image:{...design.image,hidden:true}},imageScene:8});book.format.pages=book.pageSequence.length;
 for(const scene of book.scenes)scene.image=stampSceneAsset(book,scene.index,scene.image,{at});
 const next=structuredClone(book);next.scenes[7].art+=' Show a basket.';
 const report=dependencyReport(next),impact=compareBookDependencies(book,next);
 assert.equal(report.pages.find(page=>page.id==='extra-art').status,'stale');assert.equal(report.pages.find(page=>page.id==='hidden-art').status,'not-applicable');
 assert.ok(impact.affectedPageIds.includes('extra-art'));assert.ok(!impact.affectedPageIds.includes('hidden-art'));assert.equal(report.cover.status,'stale');
 next.coverDesign.image.scene=1;assert.equal(dependencyReport(next).cover.status,'current');assert.equal(compareBookDependencies(book,next).coverAffected,true);
});

test('uploaded art records attachment context, while edits preserve unresolved source history',()=>{
 const book=fixture({stamped:false}),upload=stampCharacterAsset(book,asset('uploaded.png'),{operation:'uploaded',at});book.characterSheet=upload;
 assert.equal(dependencyReport(book).characters.status,'current');assert.equal(dependencyReport(book).characters.operation,'uploaded');
 const unknownEdit=stampSceneAsset(book,1,asset('edited.png'),{operation:'edited',at,parentAsset:book.scenes[0].image});book.scenes[0].image=unknownEdit;assert.equal(dependencyReport(book).scenes[0].status,'unknown');
 const known=fixture();known.scenes[2].text+=' A changed event.';const old=known.scenes[2].image;
 known.scenes[2].image=stampSceneAsset(known,3,asset('edit-stale.png'),{operation:'edited',at,parentAsset:old});assert.equal(dependencyReport(known).scenes[2].status,'stale');
 known.scenes[2].image=stampSceneAsset(known,3,asset('regenerated.png'),{operation:'generated',at});assert.equal(dependencyReport(known).scenes[2].status,'current');
});

test('verified filename remaps preserve stamps without rebasing any story dependency',()=>{
 const book=fixture(),next=structuredClone(book),map=new Map([['cast.png','new-cast.png'],['scene-1.png','new-scene-1.png']]);
 next.characterSheet.file='new-cast.png';next.characterSheet=remapAssetDependencyStamp(next.characterSheet,map);
 next.scenes[0].image.file='new-scene-1.png';next.scenes[0].image=remapAssetDependencyStamp(next.scenes[0].image,map);
 assert.equal(dependencyReport(next).scenes[0].status,'current');assert.equal(dependencyReport(next).scenes[1].status,'stale');
 next.scenes[0].text+=' A later change.';assert.equal(dependencyReport(next).scenes[0].status,'stale');assert.equal(book.scenes[0].image.file,'scene-1.png');
});

test('saved change trail captures bounded impacts without changing art or approvals',()=>{
 const book=fixture(),next=structuredClone(book);next.scenes[7].text+=' Another sentence.';next.revision++;
 const recorded=appendChangeRecord(book,next,{at,reason:'Manuscript saved'});assert.equal(recorded.dependencyChanges.events.length,1);assert.deepEqual(recorded.dependencyChanges.events[0].affectedSceneIndices,[7,8,9]);
 assert.deepEqual(recorded.scenes,next.scenes);assert.deepEqual(recorded.checks,next.checks);assert.equal(next.dependencyChanges,undefined);
 assert.equal(appendChangeRecord(book,book),book);
 const many=structuredClone(book);many.dependencyChanges={version:1,events:Array(60).fill(recorded.dependencyChanges.events[0])};assert.equal(appendChangeRecord(many,next,{at}).dependencyChanges.events.length,50);
});

test('report UI is escaped, read-only and navigates through an explicit callback',()=>{
 const book=fixture({stamped:false}),before=JSON.stringify(book),listeners={};const container={innerHTML:'',addEventListener(type,listener){listeners[type]=listener;},removeEventListener(type){delete listeners[type];},contains(){return true;}};
 const visits=[],cleanup=mountChangeTracking(container,{getBook:()=>book,onNavigate:value=>visits.push(value)});
 assert.match(container.innerHTML,/History unknown/);assert.match(container.innerHTML,/never start a paid request automatically/);assert.doesNotMatch(container.innerHTML,/data-generate|onclick=/);
 const button={dataset:{dependencyTab:'design',dependencyScene:'8',dependencyPage:'scene-8-art'},hasAttribute(){return false;}};
 listeners.click({target:{closest:()=>button},preventDefault(){},stopPropagation(){}});assert.deepEqual(visits,[{tab:'design',sceneIndex:8,pageId:'scene-8-art'}]);
 assert.equal(JSON.stringify(book),before);cleanup();assert.deepEqual(listeners,{});
});

test('stamps require exact target binding and bounded operation records',()=>{
 const book=fixture(),stamp=book.scenes[0].image.dependencyStamp;
 assert.equal(validDependencyStamp(stamp,book.scenes[0].image,'scene',2),false);
 assert.equal(validDependencyStamp(stamp,{file:'different.png'},'scene',1),false);
 assert.throws(()=>stampAssetDependencies(book,asset('huge.png'),{kind:'scene',sceneIndex:1,at,requestPrompt:'x'.repeat(40001)}),/bounds/);
 assert.throws(()=>dependencyInputSnapshot(book,{kind:'scene',sceneIndex:99}),/existing scene/);
});
