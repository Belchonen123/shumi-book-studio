import test from 'node:test';import assert from 'node:assert/strict';
import {produceBook} from '../public/production.js';
function fixture(){return {id:'test-book',revision:1,mode:'ai',characterSheet:null,scenes:Array.from({length:12},(_,i)=>({index:i+1,image:null}))};}
function harness(initial=fixture()){
 let saved=structuredClone(initial);const calls=[];
 const api=async(url,method='GET',body)=>{calls.push({url,method,body});if(method==='GET')return structuredClone(saved);if(url==='/api/books')return structuredClone(saved);assert.equal(body.revision,saved.revision);saved.revision++;if(url.endsWith('/characters'))saved.characterSheet={file:'reference-v1.png'};else saved.scenes[body.scene-1].image={file:'scene-'+body.scene+'.png',reference:saved.characterSheet.file};return structuredClone(saved);};
 return {api,calls,get saved(){return saved;}};
}
test('one action generates text, reference, then every scene with current revisions',async()=>{
 const h=harness(),r=await produceBook({api:h.api,options:{storyId:'test'},quality:'print'});assert.equal(r.status,'complete');assert.equal(r.book.scenes.filter(s=>s.image).length,12);assert.equal(h.calls.filter(c=>c.method==='POST').length,14);assert.ok(h.calls.filter(c=>c.url.endsWith('/illustrate')).every(c=>c.body.quality==='print'));
});
test('pause waits for the current request and resume preserves completed artwork',async()=>{
 const h=harness();let pause=false;const first=await produceBook({api:h.api,onProgress:e=>{if(e.book?.scenes[0].image)pause=true;},shouldPause:()=>pause});assert.equal(first.status,'paused');assert.equal(first.book.scenes.filter(s=>s.image).length,1);const callsBefore=h.calls.length;const final=await produceBook({api:h.api,bookId:first.book.id});assert.equal(final.status,'complete');assert.equal(h.calls.slice(callsBefore).filter(c=>c.method==='POST').length,11);assert.equal(final.book.scenes[0].image.file,'scene-1.png');
});
test('foundation mode produces editable text and reference without page charges',async()=>{
 const h=harness();await produceBook({api:h.api,scope:'foundation'});assert.equal(h.calls.filter(c=>c.method==='POST').length,2);assert.equal(h.saved.scenes.filter(s=>s.image).length,0);
});
test('an ambiguous provider error stops the sequence without retry',async()=>{
 const h=harness();let imageCalls=0;await assert.rejects(produceBook({api:async(...args)=>{if(args[0].endsWith('/illustrate')){imageCalls++;throw new Error('Ambiguous provider failure');}return h.api(...args);}}),/Ambiguous/);assert.equal(imageCalls,1);assert.ok(h.saved.characterSheet);
});
test('a changed character reference stops before new image generation',async()=>{
 const b=fixture();b.characterSheet={file:'reference-v1.png'};const h=harness(b);let gets=0;await assert.rejects(produceBook({bookId:b.id,api:async(...args)=>{const result=await h.api(...args);if((args[1]||'GET')==='GET'&&++gets===2)result.characterSheet.file='reference-v2.png';return result;}}),/reference changed/);assert.equal(h.calls.filter(c=>c.method==='POST').length,0);
});
test('resume flags existing pages from an old character reference without replacing them',async()=>{
 const b=fixture();b.characterSheet={file:'reference-v2.png'};b.scenes[0].image={file:'keep.png',reference:'reference-v1.png'};const h=harness(b);await assert.rejects(produceBook({api:h.api,bookId:b.id}),/earlier character reference/);assert.equal(h.calls.filter(c=>c.method==='POST').length,0);assert.equal(h.saved.scenes[0].image.file,'keep.png');
});

test('locked missing artwork blocks automatic generation before a paid request',async()=>{
 const b=fixture();b.characterSheet={file:'reference-v1.png'};b.scenes[0].design={image:{locked:true}};const h=harness(b);await assert.rejects(produceBook({api:h.api,bookId:b.id}),/Unlock scene 1/);assert.equal(h.calls.filter(c=>c.method==='POST').length,0);
});
