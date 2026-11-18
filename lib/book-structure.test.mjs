import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options,layoutForSave} from './core.mjs';
import {convertBookFormat,mountBookSettings} from '../public/book-settings.js';
import {applyPageOperation} from '../public/page-sequence.js';
import {physicalPages} from '../public/page-model.js';
import {bookContentHash} from './proof-records.mjs';
import {inspectProjectPackage,restoreProjectPackage} from './project-packages.mjs';
import {zipSync,strToU8} from 'fflate';
const book=()=>makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',format:{trim:[6,9],bleed:true}}));
test('non-square creation, resizing and independent pages share real trim geometry',()=>{
 const b=book();assert.deepEqual(b.format.trim,[6,9]);assert.equal(physicalPages(b)[0].width,432);assert.equal(physicalPages(b)[0].height,648);
 const a=applyPageOperation(b,{type:'add',kind:'composed',imageScene:1,text:'An independent page.'});const c=convertBookFormat(a,{...a.format,trim:[8,10]});
 assert.equal(c.format.pages,33);assert.notEqual(c.scenes[0].design.layers[0].w,a.scenes[0].design.layers[0].w);assert.notEqual(c.pageSequence.at(-1).design.layers[0].w,a.pageSequence.at(-1).design.layers[0].w);
 assert.deepEqual(c.scenes.map(s=>s.text),b.scenes.map(s=>s.text));assert.deepEqual(b.format.trim,[6,9]);
 const saved=layoutForSave({format:c.format,pageSequence:c.pageSequence},a);assert.deepEqual(saved.format.trim,[8,10]);assert.equal(saved.pages,33);assert.equal(saved.changed,true);
});
test('lock checks block trim conversion and stale page counts are rejected without padding',()=>{
 const b=book();b.scenes[2].design.layers[0].locked=true;assert.throws(()=>convertBookFormat(b,{...b.format,trim:[8,10]}),/Unlock/);assert.throws(()=>layoutForSave({format:{...b.format,trim:[8,10]}},b),/Unlock/);
 assert.throws(()=>layoutForSave({format:{...b.format,pages:100}},b),/page count/);assert.equal(b.format.pages,32);
});
test('format and page-order changes invalidate proof hashes and explicit reset restores default pages',()=>{
 const b=book(),next=applyPageOperation(b,{type:'move',id:'title',to:2});assert.notEqual(bookContentHash(b),bookContentHash(next));
 const reset=layoutForSave({pageSequence:null,format:{...next.format,pages:32}},next);assert.equal(reset.pageSequence,undefined);assert.equal(reset.pages,32);
});
test('portable project restoration retains arbitrary pages, non-square trim and bleed',()=>{
 let b=book();b=applyPageOperation(b,{type:'add',kind:'text',text:'PORTABLE_PAGE_SENTINEL'});b=applyPageOperation(b,{type:'add',kind:'blank'});
 const inspected=inspectProjectPackage(zipSync({'book.json':strToU8(JSON.stringify(b))})),restored=restoreProjectPackage(inspected).book;
 assert.notEqual(restored.id,b.id);assert.deepEqual(restored.format,b.format);assert.deepEqual(restored.pageSequence,b.pageSequence);assert.equal(physicalPages(restored).length,34);assert.ok(Object.values(restored.checks).every(v=>!v));
});
test('format preview exposes custom-trim uncertainty without claiming listed checks passed',()=>{
 const values={binding:'paperback',market:'us',width:'6.1',height:'9',ink:'premium color',paper:'white',bleed:'false'},preview={innerHTML:'',textContent:''};
 const form={addEventListener(){},removeEventListener(){},querySelector(selector){return selector==='[name=template-confirm]'?{checked:false}:{value:values[selector.match(/format-([a-z]+)/)?.[1]]};}};
 const container={innerHTML:'',querySelector(selector){return selector==='form'?form:preview;}};
 const cleanup=mountBookSettings(container,{getBook:book,onApply(){throw new Error('Preview must not mutate the book');},toast(){}});
 assert.match(preview.innerHTML,/Custom trim/);assert.match(preview.innerHTML,/Confirm its availability and page limit in KDP/);assert.doesNotMatch(preview.innerHTML,/Listed format checks pass/);cleanup();
});
