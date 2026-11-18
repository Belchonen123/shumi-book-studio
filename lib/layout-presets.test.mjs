import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options} from './core.mjs';
import {applyLayoutPreset,planLayoutChange} from '../public/layout-presets.js';
import {physicalPages} from '../public/page-model.js';
const fixture=()=>makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'facing'}));

test('artwork layout stages all story pages with their existing artwork and editable text',()=>{
 const original=fixture();original.scenes.forEach((scene,index)=>scene.image={url:'/scene-'+index+'.png',file:'scene-'+index+'.png'});original.checks.editorial=true;
 const before=JSON.stringify(original),converted=applyLayoutPreset(original,'overlay'),pages=physicalPages(converted);
 assert.equal(original.layout,'facing');assert.equal(JSON.stringify(original),before);assert.equal(converted.format.pages,24);assert.equal(pages.length,24);
 const storyPages=pages.filter(page=>page.scene);assert.equal(storyPages.length,12);assert.ok(storyPages.every(page=>page.side==='art'&&page.scene.image));
 for(let index=0;index<12;index++){const scene=converted.scenes[index];assert.deepEqual(scene.image,original.scenes[index].image);assert.equal(scene.text,original.scenes[index].text);assert.equal(scene.source,original.scenes[index].source);assert.equal(scene.design.layers[0].side,'art');assert.equal(scene.design.layers[0].y,400);}
 assert.equal(converted.checks.editorial,false);
});

test('custom positions and all extra layers are preserved while hidden-side layers move into view',()=>{
 const original=fixture(),story=original.scenes[0].design.layers[0];story.y=111;story.h=222;original.scenes[0].design.layers.push({...structuredClone(story),id:'caption',text:'A caption',x:100,y:85});
 const converted=applyLayoutPreset(original,'overlay');assert.equal(converted.scenes[0].design.layers.length,2);assert.equal(converted.scenes[0].design.layers[0].y,111);assert.equal(converted.scenes[0].design.layers[0].h,222);assert.equal(converted.scenes[0].design.layers[1].x,100);assert.ok(converted.scenes[0].design.layers.every(layer=>layer.side==='art'));
 const facing=applyLayoutPreset(converted,'facing');assert.equal(facing.scenes[0].design.layers[0].side,'text');assert.equal(facing.scenes[0].design.layers[1].side,'art');assert.equal(facing.format.pages,32);
});

test('affected locks block conversion while unchanged image locks remain intact',()=>{
 const original=fixture();original.scenes[0].design.layers[0].locked=true;
 assert.deepEqual(planLayoutChange(original,'overlay').blockers,[{scene:1,layer:'Story text'}]);assert.throws(()=>applyLayoutPreset(original,'overlay'),/Unlock/);assert.doesNotThrow(()=>applyLayoutPreset(original,'overlay',{preview:true}));
 original.scenes[0].design.layers[0].locked=false;original.scenes[0].design.image.locked=true;const converted=applyLayoutPreset(original,'overlay');assert.equal(converted.scenes[0].design.image.locked,true);
});

test('single-sided and facing conversions have exact physical page plans without deleting images',()=>{
 const overlay=applyLayoutPreset(fixture(),'overlay'),single=applyLayoutPreset(overlay,'single');assert.equal(physicalPages(single).length,32);assert.equal(single.format.pages,32);assert.equal(physicalPages(single).filter(p=>p.blank).length,13);
 const facing=applyLayoutPreset(single,'facing');assert.equal(physicalPages(facing).length,32);assert.equal(facing.scenes[0].design.layers[0].y,160);assert.equal(facing.scenes[0].design.layers[0].h,290);assert.throws(()=>planLayoutChange(facing,'unknown'),/supported/);
});

test('default Story text gains a readable backdrop over art and restores transparent facing style',()=>{
 for(const target of ['overlay','single']){
  const original=fixture(),converted=applyLayoutPreset(original,target),story=converted.scenes[0].design.layers[0];
  assert.equal(story.fillOpacity,.88);assert.equal(story.fill,'#fffdf7');assert.equal(story.opacity,1);assert.equal(story.y,400);
  assert.equal(original.scenes[0].design.layers[0].fillOpacity,0);
  const restored=applyLayoutPreset(converted,'facing').scenes[0].design.layers[0];assert.equal(restored.fillOpacity,0);assert.equal(restored.y,160);
 }
});

test('layout backdrop adaptation preserves customized geometry, colors and opacity in both directions',()=>{
 for(const customization of [{y:123},{fill:'#112233'},{color:'#445566'},{opacity:.5},{fillOpacity:.4},{rotation:15}]){
  const original=fixture();Object.assign(original.scenes[0].design.layers[0],customization);
  const before=structuredClone(original.scenes[0].design.layers[0]),converted=applyLayoutPreset(original,'overlay').scenes[0].design.layers[0];
  assert.equal(converted.fillOpacity,before.fillOpacity);assert.equal(converted.fill,before.fill);assert.equal(converted.color,before.color);assert.equal(converted.opacity,before.opacity);
  if(customization.y)assert.equal(converted.y,customization.y);
 }
 const overlay=applyLayoutPreset(fixture(),'overlay');overlay.scenes[0].design.layers[0].fillOpacity=.45;
 assert.equal(applyLayoutPreset(overlay,'facing').scenes[0].design.layers[0].fillOpacity,.45);
});

test('conversion ungroups only groups split across page sides and preserves source, artwork and custom geometry',()=>{
 const original=applyLayoutPreset(fixture(),'overlay'),scene=original.scenes[0];scene.design.layers[0].y=123;scene.design.layers[0].groupId='g_split';scene.design.image.groupId='g_split';
 scene.design.layers.push({...structuredClone(scene.design.layers[0]),id:'caption',groupId:'g_stays',x:111},{...structuredClone(scene.design.layers[0]),id:'decoration',groupId:'g_stays',x:222});
 const converted=applyLayoutPreset(original,'facing'),after=converted.scenes[0];assert.equal(after.design.image.groupId,undefined);assert.equal(after.design.layers[0].groupId,undefined);assert.equal(after.design.layers[0].y,123);assert.equal(after.design.layers[1].groupId,'g_stays');assert.equal(after.design.layers[2].groupId,'g_stays');assert.equal(after.design.layers[1].x,111);assert.deepEqual(after.image,scene.image);assert.equal(after.source,scene.source);assert.equal(after.text,scene.text);
 scene.design.image.locked=true;assert.deepEqual(planLayoutChange(original,'facing').blockers,[{scene:1,layer:'Scene artwork'}]);assert.throws(()=>applyLayoutPreset(original,'facing'),/Unlock/);
});
