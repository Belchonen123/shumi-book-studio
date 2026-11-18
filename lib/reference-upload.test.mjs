import test from 'node:test';
import assert from 'node:assert/strict';
import {zlibSync} from 'fflate';
import {decodeReferenceUpload} from './reference-upload.mjs';
import {normalizedReferenceSize,normalizeReferenceFile,saveReferenceChoice,mountReferenceUpload} from '../public/reference-upload.js';

const crcTable=Uint32Array.from({length:256},(_,i)=>{let n=i;for(let j=0;j<8;j++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc(bytes){let n=0xffffffff;for(const b of bytes)n=crcTable[(n^b)&255]^(n>>>8);return (n^0xffffffff)>>>0;}
function chunk(type,data){const out=Buffer.alloc(data.length+12);out.writeUInt32BE(data.length);out.write(type,4);out.set(data,8);out.writeUInt32BE(crc(out.subarray(4,-4)),out.length-4);return out;}
function png({width=2,height=2,color=6,level=6,raw,compressed,filter=0}={}){const channels=color===2?3:4,header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=color;raw??=Uint8Array.from({length:(width*channels+1)*height},(_,i)=>i%(width*channels+1)===0?filter:(i*31)%256);return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',compressed||zlibSync(raw,{level})),chunk('IEND',new Uint8Array())]);}
const payload=(bytes=png(),extra={})=>({png:bytes.toString('base64'),originalName:'reference.png',originalType:'image/png',sourceWidth:2,sourceHeight:2,...extra});
const normalized=()=>({blob:new Blob([png()],{type:'image/png'}),width:2,height:2,sourceWidth:2,sourceHeight:2,originalName:'reference.png',originalType:'image/png'});

test('valid RGB/RGBA normalized PNGs and common DEFLATE modes decode without Node-only APIs',()=>{
 for(const level of [0,1,6,9])for(const color of [2,6]){const image=png({width:120,height:80,color,level}),result=decodeReferenceUpload(payload(image,{sourceWidth:120,sourceHeight:80,originalName:'C:\\photos\\family:<test>.png',originalType:'image/jpeg'}));assert.equal(result.width,120);assert.equal(result.height,80);assert.ok(result.buffer instanceof Uint8Array);assert.equal(result.originalName,'family  test .png');assert.equal(result.originalType,'image/jpeg');}
});

test('corrupt PNGs, checksum/filter failures and oversized expansion are rejected before saving',()=>{
 const valid=png(),bad=Buffer.from(valid);bad[bad.length-1]^=1;assert.throws(()=>decodeReferenceUpload(payload(bad)),/checksum/);
 assert.throws(()=>decodeReferenceUpload(payload(valid.subarray(0,-3))),/chunk|Truncated/);
 assert.throws(()=>decodeReferenceUpload(payload(png({filter:5}))),/row filter/);
 const compressed=zlibSync(Uint8Array.from({length:18},()=>0));compressed[compressed.length-1]^=1;assert.throws(()=>decodeReferenceUpload(payload(png({compressed}))),/pixel checksum/);
 const bomb=png({width:1,height:1,raw:new Uint8Array(1000000)});assert.throws(()=>decodeReferenceUpload(payload(bomb,{sourceWidth:1,sourceHeight:1})),/expands beyond/);
 assert.throws(()=>decodeReferenceUpload(payload(png({width:4097,height:1,raw:new Uint8Array(1)}))),/4096/);
 assert.throws(()=>decodeReferenceUpload(payload(png({width:4096,height:4096,raw:new Uint8Array(1)}))),/16 million/);
 assert.throws(()=>decodeReferenceUpload({...payload(),png:'<script>'}),/PNG reference/);assert.throws(()=>decodeReferenceUpload({...payload(),originalType:'image/svg+xml'}),/PNG, JPEG or WebP/);assert.throws(()=>decodeReferenceUpload({...payload(),sourceWidth:100000}),/dimensions/);
});

test('browser preparation applies orientation, caps dimensions, encodes PNG and releases decoded bitmap',async()=>{
 assert.deepEqual(normalizedReferenceSize(8000,4000),{width:4096,height:2048});assert.deepEqual(normalizedReferenceSize(5000,5000),{width:4000,height:4000});assert.throws(()=>normalizedReferenceSize(20000,20000),/100 million/);
 const file=new File([png()],'cast.png',{type:'image/png'}),calls=[];let closed=0;const canvas={getContext:()=>({drawImage:(...args)=>calls.push(args)}),toBlob:(callback,type)=>{assert.equal(type,'image/png');callback(new Blob([png()],{type}));}};
 const result=await normalizeReferenceFile(file,{createBitmap:async(input,options)=>{assert.equal(input,file);assert.equal(options.imageOrientation,'from-image');return {width:5000,height:5000,close:()=>closed++};},createCanvas:()=>canvas});assert.equal(result.width,4000);assert.equal(result.height,4000);assert.equal(result.sourceWidth,5000);assert.equal(canvas.width,4000);assert.equal(calls.length,1);assert.equal(closed,1);
 await assert.rejects(normalizeReferenceFile(new File(['<svg/>'],'fake.png',{type:'image/png'})),/PNG, JPEG or WebP/);
 await assert.rejects(normalizeReferenceFile(new File([png()],'mismatch.jpg',{type:'image/jpeg'})),/does not match/);
});

test('direct reference use makes only the upload request; AI refinement uses the saved new revision',async()=>{
 let book={id:'test-book',revision:4},calls=[];const api=async(route,method,input)=>{calls.push({route,input});return {...book,revision:book.revision+1,characterSheet:{file:route.endsWith('/upload-reference')?'uploaded.png':'refined.png'}};},onBookUpdated=value=>book=value;
 const direct=await saveReferenceChoice({getBook:()=>book,api,onBookUpdated,normalized:normalized()});assert.equal(calls.length,1);assert.ok(calls[0].route.endsWith('/upload-reference'));assert.equal(calls[0].input.revision,4);assert.equal(direct.refined,false);assert.equal(book.characterSheet.file,'uploaded.png');
 calls=[];const refined=await saveReferenceChoice({getBook:()=>book,api,onBookUpdated,normalized:normalized(),refine:true,instruction:'Keep identities, simplify the background.'});assert.equal(calls.length,2);assert.ok(calls[1].route.endsWith('/edit-characters'));assert.equal(calls[1].input.revision,6);assert.equal(calls[1].input.quality,'draft');assert.equal(refined.refined,true);assert.equal(book.characterSheet.file,'refined.png');
});

test('failed AI refinement leaves uploaded reference saved without retry or lost revision',async()=>{
 let book={id:'test-book',revision:1},calls=0,failures=0;const api=async(route)=>{calls++;if(route.endsWith('/edit-characters'))throw new Error('Offline simulated failure');return {...book,revision:2,characterSheet:{file:'uploaded.png'}};};
 const result=await saveReferenceChoice({getBook:()=>book,api,onBookUpdated:value=>book=value,normalized:normalized(),refine:true,instruction:'Preserve the face.',onRefinementFailure:()=>failures++});assert.equal(result.refinementFailed,true);assert.equal(book.revision,2);assert.equal(book.characterSheet.file,'uploaded.png');assert.equal(calls,2);assert.equal(failures,1);
 await assert.rejects(saveReferenceChoice({getBook:()=>book,api,onBookUpdated:()=>{},normalized:normalized(),refine:true,instruction:'x'}),/4–2,500/);assert.equal(calls,2);
});

test('choosing a reference prepares only a local preview until an explicit action',async()=>{
 const previousBitmap=globalThis.createImageBitmap,previousDocument=globalThis.document;let requests=0;const events={},nodes=new Map(),buttons=[{},{}],node=selector=>{if(!nodes.has(selector))nodes.set(selector,{innerHTML:'',textContent:'',value:'Keep identities.'});return nodes.get(selector);};
 const container={innerHTML:'',querySelector:node,querySelectorAll:()=>buttons,addEventListener:(name,fn)=>events[name]=fn,removeEventListener:name=>delete events[name]};
 globalThis.createImageBitmap=async()=>({width:2,height:2,close(){}});globalThis.document={createElement:()=>({getContext:()=>({drawImage(){}}),toBlob:callback=>callback(new Blob([png()],{type:'image/png'}))})};
 let cleanup;try{cleanup=mountReferenceUpload(container,{getBook:()=>({id:'test-book'}),api:async()=>requests++,runOperation:async()=>requests++,onBookUpdated:()=>{}});await events.change({target:{hasAttribute:()=>true,files:[new File([png()],'reference.png',{type:'image/png'})]},stopPropagation(){}});assert.equal(requests,0);assert.match(node('[data-reference-preview]').innerHTML,/blob:/);assert.match(node('[data-reference-status]').textContent,/Preview ready/);assert.ok(buttons.every(b=>b.disabled===false));}finally{cleanup?.();globalThis.createImageBitmap=previousBitmap;globalThis.document=previousDocument;}
});
