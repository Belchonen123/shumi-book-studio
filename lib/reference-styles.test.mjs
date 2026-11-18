import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options} from './core.mjs';
import {validateDesign} from './design.mjs';
import {physicalPages} from '../public/page-model.js';
import {applyPageOperation} from '../public/page-sequence.js';
import {pageGeometry,resizeDesign} from '../public/book-format.js';
import {listReferenceStyles,referenceStyleDefinition,normalizeReferenceStyle,getReferenceStylePrompt,referenceStyleWritingTargets,previewReferenceStyle,applyReferenceStyle} from '../public/reference-styles.js';
import {mountReferenceStyles} from '../public/reference-style-ui.js';
const id='playground-picturebook';
function fixture(layout='facing'){
 const book=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout}));
 book.scenes.forEach((scene,index)=>{scene.text=`Unique story moment ${index+1}.`;scene.design.layers[0].text=scene.text;scene.image={file:`scene-${index+1}.png`,url:`/assets/scene-${index+1}.png`,width:2560,height:2560};scene.imageHistory=[{file:`earlier-${index+1}.png`}];});return book;
}
test('named preset records measured geometry and explicit font/art limitations; definitions cannot be mutated globally',()=>{
 const spec=referenceStyleDefinition(id);assert.equal(spec.source.width,720);assert.equal(spec.source.pages,29);assert.equal(spec.source.storyPages,28);assert.deepEqual(spec.panels.bottom,{x:25,y:584,w:670,h:112});
 assert.equal(spec.typography.fill,'#fffbef');assert.equal(spec.typography.color,'#173b45');assert.equal(spec.typography.fillOpacity,.89);assert.equal(spec.typography.radius,15);assert.equal(spec.typography.sourceFont,'DejaVu Sans');assert.equal(spec.typography.font,'Source Sans 3');
 spec.panels.bottom.x=999;assert.equal(listReferenceStyles()[0].panels.bottom.x,25);assert.throws(()=>referenceStyleDefinition('invented'),/supported reference/);
 assert.deepEqual(normalizeReferenceStyle(id),{id,version:1,variant:'alternating',showPageNumbers:false});assert.equal(normalizeReferenceStyle(null),null);
 for(const value of [{id,version:2},{id,variant:'unknown'},{id,showPageNumbers:'true'},{id:'other'},[]])assert.throws(()=>normalizeReferenceStyle(value));
 const prompt=getReferenceStylePrompt({referenceStyle:{id}});assert.match(prompt,/rendering and layout guidance only/);assert.match(prompt,/Do not move a Bible story to a modern playground/);assert.match(prompt,/without lettering/);assert.equal(getReferenceStylePrompt({}),'');
});

test('preview is read-only; applying measured captions keeps every manuscript, source and original image',()=>{
 const book=fixture(),before=JSON.stringify(book),preview=previewReferenceStyle(book,id,{variant:'full-image'});assert.equal(preview.blockers.length,0);assert.equal(preview.fromPages,32);assert.equal(preview.toPages,24);assert.equal(JSON.stringify(book),before);
 const next=applyReferenceStyle(book,id,{variant:'full-image'});assert.equal(next.layout,'overlay');assert.equal(next.format.pages,24);assert.equal(next.scenes.length,12);assert.equal(JSON.stringify(book),before);
 for(let index=0;index<12;index++){
  const scene=next.scenes[index],original=book.scenes[index],story=scene.design.layers.find(layer=>layer.id==='story');assert.equal(scene.text,original.text);assert.equal(scene.source,original.source);assert.deepEqual(scene.image,original.image);assert.deepEqual(scene.imageHistory,original.imageHistory);
  assert.equal(story.side,'art');assert.equal(story.text,original.text);assert.equal(story.size,17);assert.equal(story.radius,12.75);assert.equal(story.fillOpacity,.89);assert.equal(story.color,'#173b45');assert.equal(scene.design.image.x,0);assert.equal(scene.design.image.w,612);validateDesign(scene.design);
 }
 assert.ok(physicalPages(next).filter(page=>page.scene).every(page=>page.footer===null));assert.ok(physicalPages(next)[0].footer);
 assert.ok(!preview.warnings.some(message=>message.includes('below 300')));
 const bleedBook=structuredClone(book);bleedBook.format.bleed=true;assert.ok(previewReferenceStyle(bleedBook,id).warnings.some(message=>message.includes('below 300')));
});

test('caption variants use measured zones with binding-safe insets and matching writing targets',()=>{
 const book=fixture('overlay');book.format.trim=[6,9];book.format.bleed=true;const next=applyReferenceStyle(book,id),preview=previewReferenceStyle(book,id);
 assert.deepEqual(next.format.trim,[6,9]);assert.ok(preview.changes.some(change=>change.zone==='top-left'&&change.safeInsetApplied));
 for(const page of physicalPages(next).filter(page=>page.scene)){
  const layer=page.scene.design.layers.find(layer=>layer.id==='story'),safe=pageGeometry(next,page.number).safe;assert.ok(layer.x>=safe.x-.001&&layer.y>=safe.y-.001);assert.ok(layer.x+layer.w<=safe.x+safe.w+.001);assert.ok(layer.y+layer.h<=safe.y+safe.h+.001);
  const image=page.scene.design.image;assert.equal(image.w,image.h,'Square originals must cover-crop, not stretch.');assert.ok(image.x<=-9&&image.y<=-9&&image.x+image.w>=441&&image.y+image.h>=657);
 }
 const targets=referenceStyleWritingTargets(next);assert.deepEqual(targets.filter(target=>target.max===16).map(target=>target.index),[3,5,7,8,10]);assert.equal(targets[0].max,40);
 assert.ok(referenceStyleWritingTargets({...next,referenceStyle:{id,variant:'full-image'}}).every(target=>target.min===25&&target.max===40));assert.deepEqual(referenceStyleWritingTargets(book),[]);
});

test('custom page order and all independent designs survive preset application unchanged',()=>{
 let book=applyPageOperation(fixture(),{type:'add',kind:'composed',imageScene:2,text:'Keep my independently designed page.'},{idFactory:()=> 'custom'});
 book=applyPageOperation(book,{type:'move',id:'custom',to:0});book.pageSequence[0].design.layers[0].locked=true;
 const before=structuredClone(book),next=applyReferenceStyle(book,id);assert.deepEqual(next.pageSequence,before.pageSequence);assert.equal(next.layout,before.layout);assert.equal(next.format.pages,before.format.pages);assert.equal(physicalPages(next)[0].id,'custom');assert.equal(next.scenes[0].design.layers[0].side,'text');
 assert.deepEqual(next.scenes.map(scene=>[scene.text,scene.image,scene.imageHistory]),before.scenes.map(scene=>[scene.text,scene.image,scene.imageHistory]));
});

test('locked affected layers and locked group members block the explicit apply without partial changes',()=>{
 for(const kind of ['story','image','group']){
  const book=fixture('overlay'),design=book.scenes[0].design;
  if(kind==='story')design.layers[0].locked=true;if(kind==='image')design.image.locked=true;
  if(kind==='group'){design.layers[0].groupId='protected';design.layers.push({...structuredClone(design.layers[0]),id:'locked-caption',locked:true});}
  const before=JSON.stringify(book),preview=previewReferenceStyle(book,id);assert.ok(preview.blockers.length);assert.throws(()=>applyReferenceStyle(book,id),/Unlock affected layers/);assert.equal(JSON.stringify(book),before);
 }
});

test('explicit page-number option is validated and warns about bottom-caption overlap',()=>{
 const book=fixture(),next=applyReferenceStyle(book,id,{showPageNumbers:true}),preview=previewReferenceStyle(book,id,{showPageNumbers:true});assert.equal(next.referenceStyle.showPageNumbers,true);assert.ok(physicalPages(next).filter(page=>page.scene).every(page=>page.footer));assert.ok(preview.warnings.some(message=>message.includes('overlap')));
});

test('corner radius scales alongside text geometry during trim conversion',()=>{
 const book=applyReferenceStyle(fixture(),id),design=book.scenes[0].design,resized=resizeDesign(design,book,{...book.format,trim:[6,9]});assert.equal(resized.issues.length,0);assert.equal(resized.design.layers[0].radius,9);assert.equal(design.layers[0].radius,12.75);
});

test('preset UI previews on mount and applies only after the explicit button',async()=>{
 let book=fixture(),applied=0;const before=JSON.stringify(book),listeners=new Map(),container={innerHTML:'',addEventListener:(type,fn)=>listeners.set(type,fn),removeEventListener:(type,fn)=>{if(listeners.get(type)===fn)listeners.delete(type);}};
 const cleanup=mountReferenceStyles(container,{getBook:()=>book,onApply:next=>{applied++;book=next;},toast:()=>{}});assert.equal(applied,0);assert.equal(JSON.stringify(book),before);assert.match(container.innerHTML,/Apply this style to the draft/);assert.match(container.innerHTML,/Source Sans 3/);assert.match(container.innerHTML,/32 → 24/);
 const button={disabled:false};await listeners.get('click')({target:{closest:()=>button},preventDefault(){},stopPropagation(){}});assert.equal(applied,1);assert.equal(book.referenceStyle.id,id);assert.equal(book.scenes.length,12);cleanup();assert.equal(listeners.size,0);
});
