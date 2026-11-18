import test from 'node:test';
import assert from 'node:assert/strict';
import {creationReview,creationReviewMarkup} from '../public/creation-review.js';
import {options,makeBook} from './core.mjs';
import {createEditorialDraft} from './editorial.mjs';
import {generateCharacterSheet,generateIllustration,editArtwork} from './openai.mjs';

test('editor checkpoint is bound to the guided book and separates production from publication',()=>{
 const book={id:'book-a'},job={bookId:'book-a',workflow:'guided',scope:'book',checkpoint:{kind:'manuscript',revision:2,referenceFile:null}};
 assert.equal(creationReview(book,job).tab,'manuscript');
 assert.match(creationReviewMarkup(book,job),/No page illustrations will start yet/);
 assert.match(creationReviewMarkup(book,job),/not publication/);
 assert.equal(creationReview(book,{...job,bookId:'book-b'}),null);
 assert.equal(creationReview(book,{...job,workflow:'automatic'}),null);
 job.checkpoint.kind='characters';
 assert.equal(creationReview(book,job).disabled,true);
 book.characterSheet={file:'reference.png'};
 assert.equal(creationReview(book,job).disabled,false);
 assert.equal(creationReview(book,{...job,scope:'foundation'}).button,'Approve characters & finish setup');
});

test('reference generation, refinement and scene art receive saved story and publisher context',async()=>{
 const book=makeBook(options({storyId:'tanakh-ruth',age:'5-7',style:'Warm gouache',mode:'ai',layout:'overlay'}));
 book.editorial=createEditorialDraft(book);
 book.editorial.sourcePacket.houseStyle='HOUSE_GUIDE: muted earth colors and clear silhouettes.';
 book.editorial.sourcePacket.traditionGuardrails='SOURCE_GUARD: preserve the ancient setting.';
 book.editorial.sourcePacket.sourceNotes='SOURCE_NOTES: approved reference notes for human review.';
 book.scenes[0].text='EDITED_OPENING: Ruth chose to stay with Naomi.';
 book.scenes[11].text='EDITED_ENDING: Their household found care and belonging.';
 book.editorial.scenes[1].sourceSupport='SCENE_SUPPORT: review the gleaning passage.';
 const before=JSON.stringify(book),calls=[],original=globalThis.fetch;
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWb0AAAAASUVORK5CYII=','base64');
 globalThis.fetch=async(url,init)=>{calls.push({url,payload:JSON.parse(init.body)});return new Response(JSON.stringify({data:[{b64_json:png.toString('base64')}]}));};
 try{
  await generateCharacterSheet(book,'offline-test-key');
  await editArtwork(book,'offline-test-key','Refine the shawl colors.',png,null,null,'draft',true);
  await generateIllustration(book,book.scenes[1],'offline-test-key',png);
 }finally{globalThis.fetch=original;}
 assert.equal(calls.length,3);assert.equal(JSON.stringify(book),before);
 for(const {payload} of calls){assert.match(payload.prompt,/HOUSE_GUIDE/);assert.match(payload.prompt,/SOURCE_GUARD/);assert.match(payload.prompt,/SOURCE_NOTES/);assert.match(payload.prompt,/5-7/);assert.match(payload.prompt,/not source verification or rights approval/);}
 for(const {payload} of calls.slice(0,2)){assert.match(payload.prompt,/EDITED_OPENING/);assert.match(payload.prompt,/EDITED_ENDING/);assert.match(payload.prompt,/Do not turn adult characters into children/);}
 assert.match(calls[2].payload.prompt,/SCENE_SUPPORT/);
 assert.equal(calls[2].payload.images[0].image_url,'data:image/png;base64,'+png.toString('base64'));
});

test('oversized combined image directions are rejected before a provider request',async()=>{
 const book=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'ai',layout:'overlay'}));
 book.characterGuide='G'.repeat(6000);book.editorial=createEditorialDraft(book);
 for(const key of ['references','traditionGuardrails','houseStyle'])book.editorial.sourcePacket[key]='S'.repeat(4000);
 book.editorial.sourcePacket.sourceNotes='N'.repeat(12000);
 for(const scene of book.scenes){scene.text='T'.repeat(2400);scene.art='A'.repeat(2400);}
 Object.assign(book.editorial.scenes[1],{sourceSupport:'P'.repeat(3000),visualFocus:'F'.repeat(1000),composition:'C'.repeat(1000),continuity:'C'.repeat(1600),actionConsequence:'A'.repeat(1200)});
 let calls=0;const original=globalThis.fetch;globalThis.fetch=async()=>{calls++;throw new Error('Network must not be reached.');};
 try{await assert.rejects(()=>generateIllustration(book,book.scenes[1],'offline-test-key',Buffer.from([1,2,3])),/too long.*No image request was sent/);}
 finally{globalThis.fetch=original;}
 assert.equal(calls,0);
});
