import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options} from './core.mjs';
import {validateBookPageSequence,applyValidatedPageOperation} from './page-sequence.mjs';
import {defaultPageSequence,pageSequence,pageDesign,applyPageOperation,pageSequenceWarnings} from '../public/page-sequence.js';
import {physicalPages,pagePlan} from '../public/page-model.js';
import {buildReadAlongModel} from '../public/read-along.js';
import {storyboardPages} from '../public/storyboard.js';

function book(layout='facing'){
 const b=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout}));
 b.scenes.forEach((scene,index)=>{scene.text=`Unique scene ${index+1}.`;scene.design.layers[0].text=scene.text;scene.image={file:`scene-${index+1}.png`,url:`/assets/scene-${index+1}.png`,width:2560,height:2560};});return b;
}
const add=(b,operation={})=>applyPageOperation(b,{type:'add',kind:'composed',imageScene:3,text:'An independently editable page.',...operation},{idFactory:(()=>{let n=0;return()=>'custom-'+(++n);})()});

test('legacy sequences retain exact stable page IDs, counts, scene identity and blank parity',()=>{
 for(const layout of ['facing','overlay','single']){
  const b=book(layout),before=structuredClone(b),pages=physicalPages(b);
  assert.equal(pages.length,layout==='overlay'?24:32);assert.equal(pages[0].id,'title');
  assert.deepEqual(pages.map(p=>p.id),defaultPageSequence(b).map(p=>p.id));
  for(const page of pages.filter(p=>p.scene))assert.equal(page.scene,b.scenes[page.sceneIndex]);
  if(layout==='single')assert.ok(pages.filter(p=>p.scene).every(p=>p.number%2===1));
  assert.deepEqual(b,before);
 }
});

test('reordering and removing physical pages preserves every original manuscript, image and scene',()=>{
 const source=book(),before=structuredClone(source),reordered=applyValidatedPageOperation(source,{type:'move',id:'scene-3-art',to:0});
 assert.equal(physicalPages(reordered)[0].id,'scene-3-art');assert.equal(reordered.format.pages,32);
 const removed=applyValidatedPageOperation(reordered,{type:'remove',id:'scene-3-text'});
 assert.equal(removed.format.pages,31);assert.ok(pageSequenceWarnings(removed).some(v=>v.includes('odd')));
 assert.deepEqual(removed.scenes,source.scenes);assert.deepEqual(source,before);
 assert.equal(physicalPages(removed)[1].id,'title');
 assert.equal(physicalPages(removed)[1].geometry.safe.x,18,'Binding edge follows new parity.');
});

test('scene duplicates are independent visible-side snapshots with a linked original asset',()=>{
 const source=book(),duplicate=applyPageOperation(source,{type:'duplicate',id:'scene-2-art'},{idFactory:()=> 'copy-art'});
 const page=duplicate.pageSequence.find(p=>p.id==='copy-art');
 assert.equal(page.source,'custom');assert.equal(page.imageScene,2);assert.deepEqual(page.design.layers,[]);
 assert.equal(physicalPages(duplicate).find(p=>p.id==='copy-art').image,duplicate.scenes[1].image);
 const textCopy=applyPageOperation(source,{type:'duplicate',id:'scene-2-text'},{idFactory:()=> 'copy-text'});
 const text=textCopy.pageSequence.find(p=>p.id==='copy-text');assert.equal(text.design.layers[0].side,'art');assert.equal(text.design.image.hidden,true);
 text.design.layers[0].text='A new version.';assert.equal(textCopy.scenes[1].text,'Unique scene 2.');assert.equal(source.scenes[1].text,'Unique scene 2.');
 validateBookPageSequence(textCopy.pageSequence,textCopy);
});

test('independent blank, text, art and composition pages validate at a portrait trim',()=>{
 for(const kind of ['blank','text','art','composed']){
  const source=book();source.format.trim=[6,9];const next=add(source,{kind});
  validateBookPageSequence(next.pageSequence,next);const page=physicalPages(next).at(-1);
  assert.equal(page.width,432);assert.equal(page.height,648);assert.equal(page.geometry.pdfWidth,432);assert.equal(page.geometry.pdfHeight,648);
  if(kind==='blank')assert.equal(page.blank,true);else{assert.ok(page.design);assert.equal(page.imageScene,3);assert.equal(page.design.layers.length,kind==='art'?0:1);}
 }
});

test('supplement overrides keep stable review anchors and retain all other bound content',()=>{
 const b=book(),design=pageDesign(b,'title');design.layers[0].text='A custom title page';
 const next=applyValidatedPageOperation(b,{type:'edit',id:'title',design,imageScene:1});
 const title=physicalPages(next)[0];assert.equal(title.id,'title');assert.equal(title.layers[0].text,'A custom title page');
 assert.equal(next.title,b.title);assert.equal(title.image.file,'scene-1.png');
 assert.equal(physicalPages(next).find(p=>p.id==='edition').text,physicalPages(b).find(p=>p.id==='edition').text);
 const activity=defaultPageSequence(b).find(p=>p.source==='template'&&p.template.startsWith('activity'));
 if(activity)validateBookPageSequence([{...activity,design:pageDesign(b,activity)}],b);
});

test('explicit bulk pages reach large print counts; odd working counts and a single page are preserved',()=>{
 const b=book(),large=add(b,{kind:'blank',count:796});assert.equal(large.format.pages,828);
 assert.equal(large.pageSequence.length,828);assert.equal(new Set(large.pageSequence.map(p=>p.id)).size,828);
 assert.throws(()=>add(large,{count:1}),/828/);
 const one={...b,pageSequence:[defaultPageSequence(b)[0]]};assert.equal(physicalPages(one).length,1);
 assert.throws(()=>applyPageOperation(one,{type:'remove',id:'title'}),/at least one/);
});

test('malformed page references, IDs, hidden design payloads and oversized structures are rejected',()=>{
 const b=book(),seq=defaultPageSequence(b);
 for(const pages of [[...seq,seq[0]],[{id:'bad/id',source:'blank'}],[{id:'a',source:'scene',scene:99,side:'art'}],[{id:'a',source:'custom'}],[{id:'a',source:'template',template:'unknown'}]])assert.throws(()=>validateBookPageSequence(pages,b));
 const d=pageDesign(b,'title');d.layers[0].x=Infinity;assert.throws(()=>validateBookPageSequence([{id:'bad',source:'custom',design:d}],b));
 assert.throws(()=>validateBookPageSequence(Array.from({length:829},(_,i)=>({id:String(i),source:'blank'})),b),/828/);
});

test('reader, storyboard and serializable print plan share custom sequence, geometry and text',()=>{
 let b=add(book(),{afterId:'title'});b.format={...b.format,trim:[6,9],bleed:true};
 b=applyValidatedPageOperation(b,{type:'move',id:'custom-1',to:4});
 const physical=physicalPages(b),plan=pagePlan(b),storyboard=storyboardPages(b),read=buildReadAlongModel(b);
 assert.deepEqual(plan.pages.map(p=>p.id),physical.map(p=>p.id));assert.deepEqual(storyboard.map(p=>p.id),physical.map(p=>p.id));
 assert.deepEqual(read.screens.flatMap(s=>s.pages.map(p=>p.id)),physical.map(p=>p.id));
 const screen=read.screens.find(s=>s.pages.some(p=>p.id==='custom-1'));assert.match(screen.text,/independently editable/);
 assert.equal(screen.width,864);assert.equal(screen.height,648);assert.equal(storyboard.find(p=>p.id==='custom-1').hasArt,true);
 assert.equal(physical[4].geometry.pdfWidth,441);assert.equal(physical[4].geometry.pdfHeight,666);
 assert.equal(JSON.stringify(plan).includes('/assets/'),false);
});

test('reset returns to the legacy sequence without changing canonical scenes',()=>{
 const source=book(),custom=add(source),reset=applyPageOperation(custom,{type:'reset'});
 assert.equal(reset.pageSequence,undefined);assert.equal(reset.format.pages,32);assert.deepEqual(reset.scenes,source.scenes);
});
