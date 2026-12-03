import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {makeBook,options,layoutForSave,preflight} from './core.mjs';
import {validateDesign} from './design.mjs';
import {coverForSave} from './cover-design.mjs';
import {validateEditorial} from './editorial.mjs';
import {supplementsForSave,sceneSourcesForSave} from './supplements.mjs';
import {physicalPages} from '../public/page-model.js';
import {buildReadAlongModel} from '../public/read-along.js';
import {ensureStyleReference} from './reference-style-assets.mjs';

const fixture=()=>makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'facing'}));
test('supplement updates are optional, preserve existing content and normalize newlines without truncation',()=>{
 const book=fixture(),before=JSON.stringify(book);
 assert.deepEqual(supplementsForSave({},book),{parentNote:book.parentNote,discussion:book.discussion,changed:false});
 const result=supplementsForSave({parentNote:'Caregiver\r\nnote',discussion:['First?','Second?','Third?']},book);
 assert.equal(result.parentNote,'Caregiver\nnote');assert.equal(result.changed,true);assert.equal(JSON.stringify(book),before);
 assert.equal(supplementsForSave({parentNote:book.parentNote,discussion:[...book.discussion]},book).changed,false);
 assert.equal(supplementsForSave({parentNote:'x'.repeat(6000)},book).parentNote.length,6000);
 assert.equal(supplementsForSave({discussion:['x'.repeat(1000),'Second?','Third?']},book).discussion[0].length,1000);
});

test('empty, oversized or structurally invalid supplements are rejected',()=>{
 const book=fixture();
 for(const parentNote of ['', '  ',null,3,'x'.repeat(6001)])assert.throws(()=>supplementsForSave({parentNote},book),/Caregiver note/);
 for(const discussion of [null,{},[],['One?'],['One?','Two?','Three?','Four?'],['One?',' ','Three?'],['One?',false,'Three?'],['One?','x'.repeat(1001),'Three?']])assert.throws(()=>supplementsForSave({discussion},book),/discussion questions|Discussion question/);
});

// Exercise the actual PATCH branches with isolated in-memory storage. No server is started.
const localSource=await readFile(new URL('../server.mjs',import.meta.url),'utf8'),workerSource=await readFile(new URL('../worker/index.mjs',import.meta.url),'utf8');
const localBranch=localSource.slice(localSource.indexOf("if(req.method==='PATCH'&&parts.length===3){"),localSource.indexOf("if(req.method==='POST'&&parts.length===4&&parts[3]==='upload-reference')"));
const workerBranch=workerSource.slice(workerSource.indexOf("if(req.method==='PATCH'&&p.length===3){"),workerSource.indexOf("if(req.method==='POST'&&action==='upload-reference'"));
async function patch(variant,book,value){
 let saved=null,response=null;
 const context={req:{method:'PATCH'},parts:['api','books',book.id],p:['api','books',book.id],id:book.id,uid:'isolated-reviewer',env:{},locks:new Set(),structuredClone,jobs:{withPageEdits:async(_id,fn)=>fn(null)},withBookCommit:async(_id,fn)=>fn(),productionEditing:()=>null,body:async()=>value,input:async()=>value,load:async()=>structuredClone(book),getBook:async()=>structuredClone(book),b:null,validateDesign,layoutForSave,coverForSave,validateEditorial,supplementsForSave,sceneSourcesForSave,preflight,withLock:async(_env,_uid,_id,_kind,fn)=>fn(),error:(message,status=400)=>{throw Object.assign(new Error(message),{status});},save:async next=>{saved=structuredClone(next);},putBook:async(_env,next,_uid,previous)=>{assert.equal(previous,book.revision);saved=structuredClone(next);},res:{},json:(...args)=>{response=variant==='local'?{status:args[1],data:args[2]}:{status:200,data:args[0]};return response;}};
 Object.assign(context,{ensureStyleReference,root:'unused-no-style',assets:'unused-no-style'});
 await vm.runInNewContext('(async()=>{'+(variant==='local'?localBranch:workerBranch)+'})()',context);
 return {saved,response};
}
function payload(book,extra={}){return {revision:book.revision,title:book.title,scenes:book.scenes,author:book.metadata.author,imprint:book.metadata.imprint,description:book.metadata.description,keywords:book.metadata.keywords,checks:book.checks,...extra};}
for(const variant of ['local','worker'])test(variant+' PATCH saves supplements, resets reviews and exposes edited copy to canonical export pages',async()=>{
 const book=fixture();book.checks={editorial:true,tradition:true,rights:true,metadata:true};const before=JSON.stringify(book.scenes);
 const input=payload(book,{parentNote:'A revised caregiver note for this story.',discussion:['What changed first?','Who helped?','What would you ask?']});
 const {saved,response}=await patch(variant,book,input);assert.equal(response.status,200);assert.equal(saved.revision,2);assert.equal(saved.parentNote,input.parentNote);assert.deepEqual(saved.discussion,input.discussion);assert.ok(Object.values(saved.checks).every(value=>value===false));assert.equal(JSON.stringify(saved.scenes),before);
 const pages=physicalPages(saved);assert.equal(pages.find(page=>page.id==='caregiver').text,input.parentNote);assert.equal(pages.find(page=>page.id==='discussion').text,input.discussion.join('\n\n'));assert.ok(buildReadAlongModel(saved).screens.some(screen=>screen.text.includes(input.parentNote)));
 saved.checks={editorial:true,tradition:true,rights:true,metadata:true};const omitted=await patch(variant,saved,payload(saved));assert.equal(omitted.saved.parentNote,input.parentNote);assert.deepEqual(omitted.saved.discussion,input.discussion);assert.ok(Object.values(omitted.saved.checks).every(Boolean));
 await assert.rejects(patch(variant,saved,payload(saved,{discussion:['One question only?']})),/exactly three/);assert.equal(saved.revision,2);
});

for(const variant of ['local','worker'])test(variant+' PATCH persists normalized source corrections, preserves omitted labels and rejects invalid references',async()=>{
 const book=fixture();book.checks={editorial:true,tradition:true,rights:true,metadata:true};const scenes=structuredClone(book.scenes);scenes[0].source='  Ruth 1:16–18  ';delete scenes[1].source;const before=JSON.stringify(book);
 const {saved}=await patch(variant,book,payload(book,{scenes}));assert.equal(saved.scenes[0].source,'Ruth 1:16–18');assert.equal(saved.scenes[1].source,book.scenes[1].source);assert.equal(saved.revision,2);assert.ok(Object.values(saved.checks).every(value=>value===false));assert.equal(saved.scenes[0].text,book.scenes[0].text);assert.deepEqual(saved.scenes[0].design,book.scenes[0].design);assert.equal(JSON.stringify(book),before);
 saved.checks={editorial:true,tradition:true,rights:true,metadata:true};const same=structuredClone(saved.scenes);same[0].source='  Ruth 1:16–18  ';const unchanged=await patch(variant,saved,payload(saved,{scenes:same}));assert.ok(Object.values(unchanged.saved.checks).every(Boolean));
 for(const source of ['', '  ', null, 42, 'x'.repeat(301)]){const invalid=structuredClone(saved.scenes);invalid[0].source=source;await assert.rejects(patch(variant,saved,payload(saved,{scenes:invalid})),/source reference/);}
});
