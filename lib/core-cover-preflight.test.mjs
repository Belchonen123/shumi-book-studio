import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options,preflight} from './core.mjs';
import {defaultCoverDesign,coverPlan} from '../public/cover-model.js';
const make=()=>{const b=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'ai',layout:'overlay'}));b.metadata.author='Fixture Author';b.scenes[0].image={file:'scene-1.png',width:2560,height:2560};return b;};
const cover=book=>preflight(book).checks.find(check=>check.label==='Cover wrap');

test('a valid generated cover plan moves from blocked to review without asserting publication approval',()=>{
 const b=make(),before=structuredClone(b),check=cover(b),plan=coverPlan(b);assert.equal(check.status,'review');assert.ok(check.detail.includes((plan.width/72).toFixed(3)));assert.match(check.detail,/text fit/);assert.match(check.detail,/template and physical proof/);assert.deepEqual(b,before);assert.equal(preflight(b).canPublish,false);
 b.checks={editorial:true,tradition:true,rights:true,metadata:true};assert.equal(cover(b).status,'review');assert.equal(preflight(b).canPublish,false,'human checkboxes cannot imply that a physical proof or external template was verified');
});
test('cover preflight follows the selected cover scene and the placed frame resolution',()=>{
 const b=make();b.coverDesign=defaultCoverDesign();b.coverDesign.image.scene=2;assert.equal(cover(b).status,'blocked');assert.match(cover(b).detail,/selected scene has no illustration/);
 b.scenes[1].image={file:'scene-2.png',width:1024,height:1024};assert.match(cover(b).detail,/300 source pixels/);b.coverDesign.image.w=200;b.coverDesign.image.h=200;assert.equal(cover(b).status,'review');
 b.scenes[1].image.width=undefined;assert.equal(cover(b).status,'blocked');assert.match(cover(b).detail,/pixel-dimension metadata/);
});
test('cover safe-area and barcode conflicts are real blockers that clear after the design is repaired',()=>{
 const b=make();b.coverDesign=defaultCoverDesign();b.coverDesign.textBoxes[0].y=0;b.coverDesign.textBoxes[3].y=470;b.coverDesign.textBoxes[3].h=120;const result=cover(b);assert.equal(result.status,'blocked');assert.match(result.detail,/safety guide/);assert.match(result.detail,/barcode/);b.coverDesign=defaultCoverDesign();assert.equal(cover(b).status,'review');
});
test('invalid cover settings and ineligible formats are blocked while implemented trims are accepted',()=>{
 for(const mutate of [b=>b.coverDesign={version:999},b=>{b.coverDesign=defaultCoverDesign();b.coverDesign.image.scene=13;},b=>b.format.pages=31,b=>b.format.trim=[3,9],b=>b.format.ink='standard color']){const b=make();mutate(b);const result=cover(b);assert.equal(result.status,'blocked');assert.match(result.detail,/invalid|even|4–8.5|72/);}
 const supported=make();supported.format.trim=[6,9];assert.equal(cover(supported).status,'review');
});
test('missing title or author blocks the cover without inventing requirements for optional cover copy',()=>{
 const b=make();b.metadata.author='';b.title='';const result=cover(b);assert.equal(result.status,'blocked');assert.match(result.detail,/author name is missing/);assert.match(result.detail,/title text is missing/);b.metadata.author='Fixture Author';b.title='Ruth and the harvest';b.metadata.series='';b.metadata.description='';assert.equal(cover(b).status,'review','empty optional series/back-cover text is not a geometry failure');
});

test('resolution checks use custom page artwork placement and scene design overrides',()=>{
 const b=make();for(const scene of b.scenes)scene.image={file:'fixture.png',width:2560,height:2560};
 const override=structuredClone(b.scenes[0].design);override.image.w=800;override.image.h=800;
 b.pageSequence=[{id:'override',source:'scene',scene:1,side:'art',design:override}];b.format.pages=1;
 let check=preflight(b).checks.find(x=>x.label==='Effective image resolution');assert.equal(check.status,'blocked');assert.match(check.detail,/1 image placements/);
 override.image.w=200;override.image.h=200;b.pageSequence=[{id:'custom',source:'custom',imageScene:1,design:override}];
 check=preflight(b).checks.find(x=>x.label==='Effective image resolution');assert.equal(check.status,'pass');
 b.scenes[0].image.width=undefined;assert.equal(preflight(b).checks.find(x=>x.label==='Effective image resolution').status,'blocked');
});
