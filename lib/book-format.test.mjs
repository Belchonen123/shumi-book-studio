import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultBookFormat,normalizeBookFormat,pageGeometry,printFormatIssues,resizeDesign} from '../public/book-format.js';
import {formatPresets} from '../public/print-formats.js';
import {coverGeometry,coverPlan,coverTemplateIssues,defaultCoverDesign} from '../public/cover-model.js';
import {validateCoverDesign} from './cover-design.mjs';
import {physicalPages} from '../public/page-model.js';
import {renderPage} from '../public/cloud-export.js';

const fixture=format=>({title:'Geometry fixture',metadata:{author:'Test author',description:'A short description.',series:''},format:normalizeBookFormat(format),scenes:[{image:{file:'art.png',width:3600,height:3600}}],pageSequence:[{id:'blank-1',source:'blank'},{id:'blank-2',source:'blank'}]});
test('legacy formats normalize without mutation and invalid structural values are rejected',()=>{
 const old={trim:[8.5,8.5],pages:32,ink:'premium color',paper:'white',bleed:false},before=structuredClone(old),n=normalizeBookFormat(old);
 assert.equal(n.binding,'paperback');assert.equal(n.market,'us');assert.deepEqual(old,before);n.trim[0]=6;assert.equal(defaultBookFormat.trim[0],8.5);
 assert.throws(()=>normalizeBookFormat({trim:[NaN,9]}));assert.throws(()=>normalizeBookFormat({pages:2.5}));assert.throws(()=>normalizeBookFormat({bleed:'false'}));
});
test('all published paperback and hardcover trims have real point geometry',()=>{
 for(const market of ['us','jp'])for(const p of formatPresets(market)){
  const f={trim:p.trim,market,pages:32};assert.deepEqual(printFormatIssues(f),[],p.label);const g=pageGeometry(f);assert.ok(Math.abs(g.width-p.trim[0]*72)<1e-8);assert.ok(Math.abs(g.height-p.trim[1]*72)<1e-8);
 }
 for(const p of formatPresets('us','hardcover'))assert.deepEqual(printFormatIssues({trim:p.trim,binding:'hardcover',pages:76}),[]);
 assert.ok(printFormatIssues({pages:25}).some(x=>x.includes('even')));assert.ok(printFormatIssues({ink:'standard',pages:32}).some(x=>x.includes('72')));
});
test('bleed is outside-only and binding margins mirror on even physical pages',()=>{
 const f={trim:[6,9],bleed:true,pages:302},right=pageGeometry(f,1),left=pageGeometry(f,2);
 assert.deepEqual([right.pdfWidth,right.pdfHeight],[441,666]);assert.deepEqual([right.offsetX,left.offsetX,right.offsetY],[0,9,9]);assert.equal(right.gutter,45);assert.equal(right.safe.x,45);assert.equal(left.safe.x,18);assert.equal(left.safe.x+left.safe.w,432-45);
});
test('resize preserves content, source, aspect locks and blocks locked geometry',()=>{
 const design={image:{x:54,y:54,w:504,h:504,aspectLocked:true},layers:[{id:'words',text:'Keep these words',x:54,y:420,w:504,h:120,size:24,padding:12}]},before=structuredClone(design),resized=resizeDesign(design,{trim:[8.5,8.5]},{trim:[6,9]});
 assert.deepEqual(design,before);assert.deepEqual(resized.issues,[]);assert.equal(resized.design.image.w,resized.design.image.h);assert.equal(resized.design.layers[0].text,'Keep these words');assert.notEqual(resized.design.layers[0].w,504);
 design.layers[0].locked=true;const blocked=resizeDesign(design,{trim:[8.5,8.5]},{trim:[6,9]});assert.ok(blocked.issues.length);assert.deepEqual(blocked.design,design);
});
test('paperback spine coefficients follow actual paper and ink',()=>{
 for(const [ink,paper,perPage] of [['premium color','white',.002347],['standard color','white',.002252],['black','white',.002252],['black','cream',.0025],['black','groundwood',.00235]]){
  const b=fixture({trim:[6,9],pages:100,ink,paper}),g=coverGeometry(b);assert.ok(Math.abs(g.spinePoints-100*perPage*72)<1e-9);assert.equal(g.height,666);assert.ok(Math.abs(g.width-(864+18+g.spinePoints))<1e-9);assert.deepEqual(validateCoverDesign(defaultCoverDesign(b),b),defaultCoverDesign(b));
 }
});
test('hardcover requires matching measured template and never reuses paperback dimensions',()=>{
 const b=fixture({trim:[6,9],binding:'hardcover',pages:76});assert.equal(coverPlan(b).available,false);assert.ok(coverTemplateIssues(b).length);
 b.format.coverTemplate={trim:[6,9],pages:76,ink:'premium color',paper:'white',panelWidth:6.125,panelHeight:9.25,wrap:.51,hinge:.4,spine:.3};
 const g=coverGeometry(b);assert.equal(g.available,true);assert.equal(g.templateSupplied,true);assert.ok(Math.abs(g.width/72-(1.02+12.25+.8+.3))<1e-9);assert.ok(Math.abs(g.height/72-10.27)<1e-9);assert.equal(coverPlan(b).templateVerified,false);
 b.format.pages=78;assert.equal(coverPlan(b).available,false);assert.match(coverTemplateIssues(b).join(' '),/different trim, page count/);
});
test('browser rasterizer allocates the actual rectangular bleed canvas and mirrors offsets',async()=>{
 const previous=globalThis.document,calls=[];globalThis.document={createElement:()=>({getContext:()=>new Proxy({translate:(...args)=>calls.push(args)},{get:(target,key)=>target[key]||(()=>{})})})};
 try{const b=fixture({trim:[6,9],bleed:true,pages:2});for(const page of physicalPages(b)){const c=await renderPage(b,page,page.number,new Map(),[],true);assert.equal(c.width,1838);assert.equal(c.height,2775);}assert.deepEqual(calls,[[0,9],[9,9]]);}finally{globalThis.document=previous;}
});
