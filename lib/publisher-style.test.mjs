import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createResourceStore,validatePublisherStyle} from './studio-resources.mjs';
import {makeBook,options} from './core.mjs';
import {createEditorialDraft,editorialPromptContext} from './editorial.mjs';
import {stylePreviewHTML} from '../public/resources-ui.js';
const work=fileURLToPath(new URL('../../../work/',import.meta.url));
const settings={storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',layout:'overlay',mode:'ai'};
const guide={name:'Gentle readers',voice:'Warm and concrete. Vary sentence rhythm.',vocabulary:'Use one consistent name for each object.',avoid:'Avoid abstract repeated morals.',artDirection:'Warm watercolor; source-grounded clothing.',series:'Small acts of kindness',typography:{font:'Source Sans 3',size:27.5,color:'#263D35'}};
async function fixture(){const dir=await mkdtemp(path.join(work,'publisher-style-')),assets=path.join(dir,'assets');await mkdir(assets);return {dir,assets,store:await createResourceStore({directory:path.join(dir,'resources'),assets})};}
test('publisher guides save immutable local resources with bounded canonical fields',async()=>{
 const {store,dir}=await fixture(),input=structuredClone(guide),saved=await store.createStyle({...input,unexpected:'discard'});input.voice='Mutated after saving';
 assert.equal(saved.type,'style');assert.equal(saved.guide.typography.color,'#263d35');assert.equal(saved.guide.voice,guide.voice);assert.ok(!('unexpected' in saved.guide));assert.deepEqual(await store.details(saved.id),saved);assert.deepEqual(await store.list(),[saved]);
 const reopened=await createResourceStore({directory:path.join(dir,'resources'),assets:path.join(dir,'assets')});assert.deepEqual(await reopened.details(saved.id),saved);
 const another=await store.createStyle(guide);assert.notEqual(another.id,saved.id);assert.equal((await store.list()).length,2);assert.equal(JSON.parse(await readFile(path.join(dir,'resources',saved.id+'.json'),'utf8')).guide.voice,guide.voice);
 for(const invalid of [{...guide,name:'x'},{...guide,voice:'x'.repeat(901)},{...guide,avoid:42},{...guide,typography:{...guide.typography,font:'Unbundled'}},{...guide,typography:{...guide.typography,size:'24'}},{...guide,typography:{...guide.typography,size:91}},{...guide,typography:{...guide.typography,color:'red'}}])assert.throws(()=>validatePublisherStyle(invalid));
 await assert.rejects(store.details('../outside'),/Invalid resource ID/);
});
test('preview is read-only and direction-only application preserves manuscript, art, source and typography',async()=>{
 const {store}=await fixture(),book=makeBook(options(settings));book.editorial=createEditorialDraft(book);book.editorial.sourcePacket.voice='Hand-written voice note';book.editorial.sourcePacket.sourceNotes='Source evidence stays here.';book.editorial.sourcePacket.houseStyle='Earlier conventions';book.metadata.series='Existing listing series';book.scenes[0].image={file:'immutable-art.png',reference:'immutable-reference.png'};book.scenes[0].design.layers[0].locked=true;book.checks={editorial:true,tradition:true,rights:true,metadata:true};const before=structuredClone(book),saved=await store.createStyle(guide);
 const preview=await store.preview(book,saved.id);assert.equal(preview.houseStyleBefore,'Earlier conventions');assert.equal(preview.houseStyleChanged,true);assert.equal(preview.changedTextLayers,0);assert.equal(preview.lockedTextLayers,0);assert.equal(preview.canApply,true);assert.deepEqual(book,before);
 const applied=await store.apply(book,saved.id);assert.equal(applied.revision,book.revision+1);assert.deepEqual(applied.scenes,book.scenes);assert.deepEqual(applied.metadata,book.metadata);assert.equal(applied.editorial.sourcePacket.voice,before.editorial.sourcePacket.voice);assert.equal(applied.editorial.sourcePacket.sourceNotes,before.editorial.sourcePacket.sourceNotes);assert.equal(applied.editorial.sourcePacket.houseStyle,preview.houseStyleAfter);assert.deepEqual(book,before);assert.ok(Object.values(applied.checks).every(v=>v===false));assert.match(editorialPromptContext(applied,applied.scenes[0]),/Gentle readers/);assert.ok(applied.editorial.sourcePacket.houseStyle.length<=4000);
 assert.equal((await store.preview(applied,saved.id)).canApply,false);await assert.rejects(store.apply(applied,saved.id),e=>e.status===409);
});
test('typography preview counts changes and blocks directly locked layers and locked group members',async()=>{
 const {store}=await fixture(),book=makeBook(options(settings)),saved=await store.createStyle(guide);book.scenes[0].design.layers[0].locked=true;book.scenes[1].design.layers[0].groupId='group-a';book.scenes[1].design.image.groupId='group-a';book.scenes[1].design.image.locked=true;book.scenes[2].design.layers=[];
 const before=structuredClone(book),preview=await store.preview(book,saved.id,{applyTypography:true});assert.equal(preview.storyTextLayers,11);assert.equal(preview.changedTextLayers,11);assert.equal(preview.lockedTextLayers,2);assert.deepEqual(preview.missingStoryScenes,[3]);assert.equal(preview.canApply,false);await assert.rejects(store.apply(book,saved.id,{applyTypography:true}),e=>e.status===409&&/2 locked/.test(e.message));assert.deepEqual(book,before);
 book.scenes[0].design.layers[0].locked=false;book.scenes[1].design.image.locked=false;const story=book.scenes[0].design.layers[0];book.scenes[0].design.layers.push({...story,id:'caption',text:'A manually placed caption',font:'Georgia',size:13,color:'#112233'});const original=structuredClone(book);
 const applied=await store.apply(book,saved.id,{applyTypography:true});assert.deepEqual(applied.scenes.map(s=>s.text),book.scenes.map(s=>s.text));assert.deepEqual(applied.scenes[0].design.layers[1],book.scenes[0].design.layers[1]);assert.deepEqual(applied.scenes[2].design.layers,[]);
 for(const scene of applied.scenes){const target=scene.design.layers.find(l=>l.id==='story');if(target)for(const [key,value]of Object.entries(saved.guide.typography))assert.equal(target[key],value);}
 assert.equal(applied.scenes[0].design.layers[0].x,story.x);assert.equal(applied.scenes[0].design.layers[0].w,story.w);assert.deepEqual(book,original);assert.equal(applied.history.at(-1).applyTypography,true);await assert.rejects(store.preview(book,saved.id,{applyTypography:'yes'}),/whether to apply/);
});
test('an already-matching locked story layer does not block unrelated style or typography changes',async()=>{
 const {store}=await fixture(),book=makeBook(options(settings)),saved=await store.createStyle(guide);Object.assign(book.scenes[0].design.layers[0],saved.guide.typography,{locked:true});const preview=await store.preview(book,saved.id,{applyTypography:true});assert.equal(preview.changedTextLayers,11);assert.equal(preview.lockedTextLayers,0);assert.equal(preview.canApply,true);const applied=await store.apply(book,saved.id,{applyTypography:true});assert.deepEqual(applied.scenes[0].design.layers[0],book.scenes[0].design.layers[0]);
});
test('preview display shows replacement, layer counts and locks and escapes publisher text',()=>{
 const p={revision:5,houseStyleChanged:true,houseStyleBefore:'<img src=x onerror=bad()>',houseStyleAfter:'<script>bad()</script>',applyTypography:true,changedTextLayers:7,storyTextLayers:10,lockedTextLayers:2,typography:guide.typography,affectedScenes:[1,2,3,4,5,6,7],missingStoryScenes:[11,12],canApply:false};const html=stylePreviewHTML(p);assert.match(html,/7 of 10 story text layers/);assert.match(html,/2 affected layers are locked/);assert.match(html,/Scenes 11, 12 have no story/);assert.match(html,/data-confirm-style disabled/);assert.ok(!html.includes('<script>'));assert.ok(!html.includes('<img src=x'));assert.match(html,/&lt;script&gt;/);assert.match(html,/source notes, existing voice notes and listing series remain intact/);
});
