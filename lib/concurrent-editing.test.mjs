import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options} from './core.mjs';
import {pageSequence} from '../public/page-sequence.js';
import {assertCompletedPageEdits,canRebaseArtwork} from './concurrent-editing.mjs';
const fixture=()=>{const book=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'facing'}));book.scenes[0].image={file:'saved.png'};return book;};
test('completed-page permissions cover text, artwork adjustments and independent scene compositions',()=>{
 const before=fixture(),after=structuredClone(before);after.scenes[0].text='An edited completed page.';after.scenes[0].design.image.brightness=1.2;
 after.pageSequence=pageSequence(before);after.pageSequence.find(page=>page.source==='scene'&&page.scene===1).design=structuredClone(after.scenes[0].design);
 assert.deepEqual(assertCompletedPageEdits(before,after),[1]);
 for(const mutate of [b=>b.scenes[1].text='unfinished',b=>b.scenes[0].source='different',b=>b.scenes[0].art='different',b=>b.title='different',b=>b.format.trim=[6,9],b=>b.characterGuide='different',b=>b.pageSequence.reverse(),b=>b.metadata.author='different',b=>b.scenes[1].design.image.locked=true]){
  const forbidden=structuredClone(after);mutate(forbidden);assert.throws(()=>assertCompletedPageEdits(before,forbidden),/While artwork is generating/);
 }
});
test('automatic revision rebasing accepts only newly committed production artwork',()=>{
 const base=fixture(),current=structuredClone(base);current.revision++;current.scenes[1].image={file:'new.png'};current.productionSteps=[{kind:'illustration',scene:2}];
 assert.equal(canRebaseArtwork(base,current),true);
 for(const mutate of [b=>b.scenes[0].text='another editor',b=>b.scenes[0].image.file='replaced.png',b=>b.revision++,b=>b.productionSteps[0].kind='characters',b=>b.characterSheet={file:'other-cast.png'}]){const conflict=structuredClone(current);mutate(conflict);assert.equal(canRebaseArtwork(base,conflict),false);}
});
