import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {makeBook,options} from './core.mjs';
import {checkContinuity} from './openai.mjs';
import {continuitySnapshot,continuityIsCurrent,continuityHtml,mountContinuity} from '../public/continuity-ui.js';

function png(red){const crc=data=>{let n=0xffffffff;for(const b of data){n^=b;for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;}return (n^0xffffffff)>>>0;};const chunk=(name,data)=>{const out=Buffer.alloc(data.length+12);out.writeUInt32BE(data.length);out.write(name,4);out.set(data,8);out.writeUInt32BE(crc(out.subarray(4,-4)),out.length-4);return out;};const header=Buffer.from([0,0,0,1,0,0,0,1,8,2,0,0,0]);return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(Buffer.from([0,red,20,50]))),chunk('IEND',Buffer.alloc(0))]);}
function fixture(){const book=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',layout:'overlay',mode:'ai'}));book.characterSheet={file:'canonical.png'};for(let i=0;i<3;i++)book.scenes[i].image={file:'scene-'+(i+1)+'.png'};const images={reference:png(10),scene:png(20),neighbors:[{sceneIndex:1,buffer:png(30)},{sceneIndex:3,buffer:png(40)}]};return {book,images};}
const proposal=()=>({summary:'A possible wardrobe difference needs a closer look.',issues:[{category:'clothes',severity:'review',sceneIndex:2,observation:'The selected shawl appears warmer than the reference; lighting may explain it.',suggestedFix:'Review the shawl color against the canonical reference. If it differs, restore that color while preserving all other details.'}]});
const response=body=>new Response(JSON.stringify({status:'completed',model:'offline-test',output:[{content:[{type:'output_text',text:JSON.stringify(body)}]}]}));
async function mock(fn,run){const previous=globalThis.fetch;globalThis.fetch=fn;try{return await run();}finally{globalThis.fetch=previous;}}

test('vision comparison sends actual reference, selected and adjacent image bytes once with source context',async()=>{
 const {book,images}=fixture(),before=JSON.stringify(book);let calls=0;
 await mock(async(url,init)=>{calls++;assert.ok(url.endsWith('/responses'));const payload=JSON.parse(init.body),content=payload.input[0].content,attached=content.filter(c=>c.type==='input_image');assert.equal(payload.model,'gpt-4.1-mini');assert.equal(payload.store,false);assert.equal(attached.length,4);assert.deepEqual(attached.map(c=>c.image_url),[images.reference,images.scene,...images.neighbors.map(n=>n.buffer)].map(b=>'data:image/png;base64,'+b.toString('base64')));assert.ok(attached.every(c=>c.detail==='high'));assert.match(content[0].text,/Ruth/);assert.match(content[0].text,/do not invent defects/i);assert.match(content[0].text,/no auto-fixes/);assert.match(content[0].text,/not verified|Never assert/);return response(proposal());},async()=>{const result=await checkContinuity(book,2,images,'offline-key');assert.equal(result.sceneIndex,2);assert.equal(result.referenceFile,'canonical.png');assert.deepEqual(result.comparedScenes,[2,1,3]);assert.equal(result.issues[0].severity,'review');assert.match(result.reviewNotice,/not verified/);});assert.equal(calls,1);assert.equal(JSON.stringify(book),before);
});

test('invalid image counts, adjacency, PNGs and combined size fail before any paid request',async()=>{
 const {book,images}=fixture();let calls=0;await mock(async()=>{calls++;throw new Error('Not allowed');},async()=>{
  await assert.rejects(checkContinuity(book,2,{...images,neighbors:[...images.neighbors,images.neighbors[0]]},'offline'),/at most two/);
  await assert.rejects(checkContinuity(book,2,{...images,neighbors:[images.neighbors[0],images.neighbors[0]]},'offline'),/distinct/);
  await assert.rejects(checkContinuity(book,2,{...images,neighbors:[{sceneIndex:7,buffer:png(50)}]},'offline'),/adjacent/);
  await assert.rejects(checkContinuity(book,2,{...images,reference:new Uint8Array(40)},'offline'),/PNG header/);
  const large=Buffer.alloc(14*1024*1024);png(50).copy(large);await assert.rejects(checkContinuity(book,2,{reference:large,scene:large,neighbors:[{sceneIndex:1,buffer:large}]},'offline'),/40 MiB/);
 });assert.equal(calls,0);
});

test('invalid observations and ambiguous failures never mutate artwork or trigger an automatic retry',async()=>{
 const {book,images}=fixture(),before=JSON.stringify(book);for(const invalid of [{...proposal(),issues:[{...proposal().issues[0],sceneIndex:3}]},{...proposal(),issues:[{...proposal().issues[0],category:'ethnicity'}]},{...proposal(),issues:Array(11).fill(proposal().issues[0])}]){let calls=0;await mock(async()=>{calls++;return response(invalid);},()=>assert.rejects(checkContinuity(book,2,images,'offline'),/valid bounded/));assert.equal(calls,1);}
 let calls=0;await mock(async()=>{calls++;throw new Error('offline-network');},()=>assert.rejects(checkContinuity(book,2,images,'offline'),/No automatic retry/));assert.equal(calls,1);assert.equal(JSON.stringify(book),before);
});

test('continuity UI is explicit, retains results across rerenders, stages instructions only and rejects stale proposals',async()=>{
 const {book}=fixture(),state={},handlers={},container={innerHTML:'',addEventListener:(type,fn)=>handlers[type]=fn,removeEventListener:type=>delete handlers[type]},staged=[];let calls=0;
 const result={...proposal(),bookId:book.id,revision:book.revision,sceneIndex:2,referenceFile:'canonical.png',sceneFile:'scene-2.png',comparedScenes:[2],comparedAssets:[{label:'Selected scene',file:'scene-2.png',sceneIndex:2}],reviewNotice:'AI proposal, not verified.'};
 const options={getBook:()=>book,getSceneIndex:()=>1,state,api:async(route,method,input)=>{calls++;assert.ok(route.endsWith('/check-continuity'));assert.deepEqual(input,{revision:book.revision,scene:2});return result;},runOperation:async(label,fn)=>fn(),onSuggestedEdit:(...args)=>staged.push(args)};
 let dispose=mountContinuity(container,options);assert.equal(calls,0);await handlers.click({target:{closest:selector=>selector==='[data-continuity-check]'?{}:null},stopPropagation(){}});assert.equal(calls,1);assert.equal(state.result,result);dispose();dispose=mountContinuity(container,options);assert.match(container.innerHTML,/possible wardrobe/);assert.equal(calls,1);
 const stage=()=>handlers.click({target:{closest:selector=>selector==='[data-continuity-stage]'?{dataset:{continuityStage:'0'}}:null},stopPropagation(){}});await stage();assert.deepEqual(staged,[[1,proposal().issues[0].suggestedFix]]);assert.equal(calls,1);
 assert.equal(continuityIsCurrent(book,result,state.snapshot),true);book.scenes[1].text+=' Local unsaved edit.';assert.equal(continuityIsCurrent(book,result,state.snapshot),false);await stage();assert.equal(staged.length,1);assert.match(continuityHtml(book,1,state),/Run a new comparison/);assert.notEqual(continuitySnapshot(book),state.snapshot);dispose();
});
