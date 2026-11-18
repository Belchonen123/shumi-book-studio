import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultDesign,validateDesign} from './design.mjs';

test('new designs use licensed serif text and preserve image proportions by default',()=>{
 const design=defaultDesign('Read together.');
 assert.equal(design.layers[0].font,'Source Serif 4');
 assert.equal(design.image.aspectLocked,true);
 assert.equal(design.layers[0].aspectLocked,false);
 assert.deepEqual(design.snapping,{enabled:false,step:6});
 assert.deepEqual(validateDesign(design),design);
});

test('legacy layers normalize to editable and visible without changing their geometry or font',()=>{
 const legacy=defaultDesign('Existing book.');
 delete legacy.snapping;
 for(const layer of [legacy.image,...legacy.layers])for(const flag of ['locked','hidden','aspectLocked'])delete layer[flag];
 legacy.layers[0].font='Georgia';legacy.layers[0].x=71;
 const normalized=validateDesign(legacy);
 assert.equal(normalized.layers[0].x,71);
 assert.equal(normalized.layers[0].font,'Georgia');
 assert.equal(normalized.image.aspectLocked,false);
 assert.equal(normalized.layers[0].locked,false);
 assert.equal(normalized.layers[0].hidden,false);
 assert.equal(legacy.layers[0].locked,undefined);
});

test('visibility, locking, ratio and snapping settings survive validation and remain independent',()=>{
 const design=defaultDesign('Retain this layer.');
 Object.assign(design.layers[0],{locked:true,hidden:true,aspectLocked:true,opacity:.4});
 design.snapping={enabled:true,step:12};
 const saved=validateDesign(design);
 assert.deepEqual(saved,design);
 saved.layers[0].hidden=false;
 assert.equal(design.layers[0].hidden,true);
 assert.equal(saved.layers[0].locked,true);
 assert.equal(saved.layers[0].opacity,.4);
});

test('editor flags and grid spacing reject malformed persisted input',()=>{
 for(const flag of ['locked','hidden','aspectLocked']){
  const design=defaultDesign('Validation.');design.layers[0][flag]='false';
  assert.throws(()=>validateDesign(design));
 }
 for(const snapping of [{enabled:'true',step:6},{enabled:true,step:0},{enabled:true,step:37},{enabled:true,step:NaN},null]){
  const design=defaultDesign('Validation.');design.snapping=snapping;
  assert.throws(()=>validateDesign(design));
 }
});

test('licensed serif and sans fonts are supported alongside legacy document fonts',()=>{
 for(const font of ['Source Serif 4','Source Sans 3','Georgia','Arial','Verdana']){
  const design=defaultDesign('Typography.');design.layers[0].font=font;
  assert.equal(validateDesign(design).layers[0].font,font);
 }
 const design=defaultDesign('Typography.');design.layers[0].font='Unbundled font';
 assert.throws(()=>validateDesign(design));
});
