import test from 'node:test';
import assert from 'node:assert/strict';
import {createLocalReader,localVoices,readingQueue,compareBooks,createRevisionReview,writingInsights,writingInsightsHtml} from '../public/editor-review.js';

const fixture=()=>({id:'review-fixture',revision:4,title:'A little story',layout:'facing',metadata:{description:'A draft'},scenes:[{text:'Ruth went to the field.',art:'Warm field',source:'Ruth 2',design:{layers:[]},image:{file:'first.png'}},{text:'Naomi smiled.',art:'Evening home',source:'Ruth 2',design:{layers:[]}}]});
function speech(){
 let available=[{name:'Device English',lang:'en-US',voiceURI:'local-english',localService:true},{name:'Cloud voice',lang:'en-US',voiceURI:'cloud',localService:false}];
 const synth={spoken:[],canceled:0,getVoices:()=>available,setVoices:voices=>available=voices,speak(utterance){this.spoken.push(utterance);},cancel(){this.canceled++;},pause(){this.paused=true;},resume(){this.paused=false;}};
 class Utterance{constructor(text){this.text=text;}}
 const reader=createLocalReader({synth,Utterance});reader.selectVoice(reader.voiceKey(available[0]));
 return {synth,reader};
}

test('read-aloud explicitly selects local voices and advances through scene text',()=>{
 const {synth,reader}=speech();assert.equal(localVoices(synth).length,1);
 assert.equal(reader.start(fixture()),true);assert.equal(synth.spoken.length,1);assert.equal(synth.spoken[0].voice.localService,true);
 assert.equal(reader.getState().sceneIndex,0);reader.pause();assert.equal(synth.paused,true);assert.equal(reader.getState().status,'paused');reader.resume();assert.equal(reader.getState().status,'reading');
 synth.spoken[0].onend();assert.equal(synth.spoken[1].text,'Naomi smiled.');assert.equal(reader.getState().sceneIndex,1);
 synth.spoken[1].onend();assert.equal(reader.getState().status,'finished');
});

test('remote-only or missing voices never invoke browser default speech',()=>{
 const {synth,reader}=speech();synth.setVoices([{name:'Remote',voiceURI:'remote',lang:'en',localService:false}]);
 assert.equal(reader.start(fixture()),false);assert.equal(synth.spoken.length,0);assert.match(reader.getState().message,/local voice/);
 const missing=createLocalReader();assert.equal(missing.start(fixture()),false);assert.equal(missing.getState().status,'error');
});

test('stop/dispose invalidate queued callbacks and removed local voices cannot fall back remotely',()=>{
 const {synth,reader}=speech();reader.start(fixture());const old=synth.spoken[0];reader.stop();old.onend();assert.equal(synth.spoken.length,1);
 reader.start(fixture());synth.setVoices([]);synth.spoken[1].onend();assert.equal(synth.spoken.length,2);assert.equal(reader.getState().status,'idle');
 const second=speech();second.reader.start(fixture());second.reader.dispose();second.synth.spoken[0].onend();assert.equal(second.synth.spoken.length,1);
});

test('long scene text is chunked without mixing scenes and selected-scene reading is exact',()=>{
 const book=fixture();book.scenes[0].text=Array(300).fill('kindness').join(' ');
 const chunks=readingQueue(book,0);assert.ok(chunks.length>1);assert.ok(chunks.every(chunk=>chunk.text.length<=600&&chunk.sceneIndex===0));
 assert.equal(chunks.map(c=>c.text).join(' '),book.scenes[0].text);assert.deepEqual(readingQueue(book,1),[{text:'Naomi smiled.',sceneIndex:1}]);
});

test('revision differences expose manuscript, image, layout and book-detail changes without mutation',()=>{
 const current=fixture(),previous=structuredClone(current);previous.title='Earlier title';previous.scenes[0].text='Earlier words';previous.scenes[0].image.file='old.png';previous.scenes[1].design={layers:[{id:'text'}]};
 const before=JSON.stringify({current,previous}),diff=compareBooks(current,previous);
 assert.deepEqual(diff.bookChanges,['title']);assert.equal(diff.changedScenes,2);assert.deepEqual(diff.scenes[0].changes,['Story text','Artwork']);assert.deepEqual(diff.scenes[1].changes,['Page design']);assert.equal(JSON.stringify({current,previous}),before);
});

test('book-level source direction and cover geometry differences are reported without scene edits',()=>{
 const previous=fixture();previous.editorial={sourcePacket:{voice:'Gentle voice'}};previous.coverDesign={title:{x:40,y:80,size:32}};
 const current=structuredClone(previous);current.editorial.sourcePacket.voice='Warm read-aloud voice';current.coverDesign.title.x=64;
 const before=JSON.stringify({current,previous}),diff=compareBooks(current,previous);
 assert.deepEqual(diff.bookChanges,['editorial','coverDesign']);assert.equal(diff.changedScenes,0);assert.ok(diff.scenes.every(scene=>scene.changes.length===0));assert.equal(JSON.stringify({current,previous}),before);
 const coverOnly=structuredClone(previous);coverOnly.coverDesign.title.y=110;assert.deepEqual(compareBooks(coverOnly,previous).bookChanges,['coverDesign']);
});

test('revision comparison loads metadata and snapshot without changing an unsaved draft',async()=>{
 const current=fixture();current.scenes[0].text='Unsaved current words';const before=JSON.stringify(current),calls=[];
 const review=createRevisionReview({getBook:()=>current,isDirty:()=>true,restore:async()=>{},api:async url=>{calls.push(url);return url.endsWith('/versions')?[{revision:4,current:true},{revision:2,current:false}]:{...fixture(),revision:2};}});
 await review.load();assert.equal(review.getState().selected,2);assert.equal(review.getState().snapshot.revision,2);assert.equal(review.isDirty(),true);assert.equal(JSON.stringify(current),before);assert.equal(calls.length,2);assert.equal(review.comparison().changedScenes,1);
});

test('out-of-order history responses and disposed review views cannot replace newer selection',async()=>{
 const pending=new Map(),states=[];const review=createRevisionReview({getBook:fixture,restore:async()=>{},onState:state=>states.push(state),api:url=>new Promise(resolve=>pending.set(url.split('/').at(-1),resolve))});
 const old=review.select(1),recent=review.select(2);pending.get('2')({...fixture(),revision:2});await recent;pending.get('1')({...fixture(),revision:1});await old;assert.equal(review.getState().snapshot.revision,2);
 const last=review.select(3);review.dispose();const count=states.length;pending.get('3')({...fixture(),revision:3});await last;assert.equal(states.length,count);
});

test('restore is explicit, uses selected source once, and disables restoring the current saved revision',async()=>{
 let restores=0,source;const book=fixture();const review=createRevisionReview({getBook:()=>book,api:async url=>({...fixture(),revision:Number(url.split('/').at(-1))}),restore:async rev=>{restores++;source=rev;return undefined;}});
 await review.select(4);assert.equal(await review.restoreSelected(),false);assert.equal(restores,0);await review.select(2);assert.equal(restores,0);await review.restoreSelected();assert.equal(restores,1);assert.equal(source,2);
});

test('writing prompts count unicode words, repeated openings, long sentences and missing source labels',()=>{
 const book=fixture();book.scenes[0].text='Ruth went to '+Array(26).fill('work').join(' ')+'.';book.scenes[1].text='Ruth went to Naomi. שלום עולם.';book.scenes[1].source='';
 const result=writingInsights(book);assert.equal(result.total,35);assert.deepEqual(result.repeatedOpenings,[{phrase:'ruth went to',scenes:[1,2]}]);assert.equal(result.scenes[0].longSentences[0].words,29);assert.deepEqual(result.missingSources,[2]);
 const html=writingInsightsHtml(book);assert.match(html,/NOT A QUALITY GRADE/);assert.match(html,/no saved story-direction notes/);
 book.storyCraft={storyPromise:'<bold promise>',emotionalArc:'From worry to hope',readAloudNotes:'Pause here',scenePurposes:['Meet Ruth']};const notes=writingInsightsHtml(book);assert.match(notes,/&lt;bold promise&gt;/);assert.match(notes,/Meet Ruth/);
});
