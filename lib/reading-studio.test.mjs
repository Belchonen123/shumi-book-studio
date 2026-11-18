import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {makeBook,options} from './core.mjs';
import {createEditorialDraft} from './editorial.mjs';
import {physicalPages} from '../public/page-model.js';
import {storyboardPages,mountStoryboard} from '../public/storyboard.js';
import {appendArtDirection,artDirectionPresets,mountArtDirection} from '../public/art-direction.js';
import {buildReadAlongModel,createReadAlongController,mountReadAlongView} from '../public/read-along.js';
import {buildReadAlongHtml} from '../public/read-along-export.js';

const fixture=(layout='facing')=>makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout}));
const local={voiceURI:'local-a',name:'Device English',lang:'en-US',localService:true};
const remote={voiceURI:'remote-a',name:'Remote English',lang:'en-US',localService:false};
class Utterance{constructor(text){this.text=text;}}
function speech(voices=[local,remote]){return {items:[],cancels:0,pauses:0,resumes:0,getVoices:()=>voices,speak(item){this.items.push(item);},cancel(){this.cancels++;},pause(){this.pauses++;},resume(){this.resumes++;}};}
function element(){return {innerHTML:'',textContent:'',value:'',disabled:false,clientWidth:1000,clientHeight:160,offsetTop:0,offsetHeight:20,scrollTop:0,style:{},classList:{add(){},remove(){}},focus(){this.focused=true;}};}
function container(){const nodes=new Map(),listeners=new Map();return {innerHTML:'',nodes,listeners,querySelector(selector){if(!nodes.has(selector))nodes.set(selector,element());return nodes.get(selector);},addEventListener(type,fn){listeners.set(type,fn);},removeEventListener(type,fn){if(listeners.get(type)===fn)listeners.delete(type);}};}

test('storyboard preserves every physical page, reads visible text, and keeps scene purpose without mutating books',()=>{
 for(const layout of ['facing','overlay','single']){
  const book=fixture(layout);book.editorial=createEditorialDraft(book);book.editorial.scenes[0].purpose='A choice changes the next action.';
  book.scenes[0].design.layers[0].text='Three visible words';
  book.scenes[0].design.layers.push({...book.scenes[0].design.layers[0],id:'hidden',hidden:true,text:'Do not count this'}, {...book.scenes[0].design.layers[0],id:'transparent',opacity:0,text:'Do not count this either'});
  const before=JSON.stringify(book),pages=storyboardPages(book),canonical=physicalPages(book);
  assert.equal(pages.length,layout==='overlay'?24:32);
  assert.deepEqual(pages.map(page=>[page.id,page.number,page.kind]),canonical.map(page=>[page.id,page.number,page.kind]));
  const first=pages.find(page=>page.sceneIndex===0&&page.side===book.scenes[0].design.layers[0].side);
  assert.equal(first.wordCount,3);assert.equal(first.purpose,'A choice changes the next action.');assert.equal(JSON.stringify(book),before);
 }
});

test('storyboard thumbnail and pacing clicks open the correct physical page and cleanup removes listeners',()=>{
 const book=fixture(),host=container(),opened=[];
 const dispose=mountStoryboard(host,{getBook:()=>book,renderPage:page=>'<i>'+page.number+'</i>',onOpenPage:page=>opened.push(page)});
 assert.match(host.innerHTML,/Page 32/);assert.match(host.innerHTML,/32<\/strong>/);
 host.listeners.get('click')({target:{closest:selector=>selector==='[data-storyboard-page]'?{dataset:{storyboardPage:'1'}}:null},stopPropagation(){}});
 host.listeners.get('click')({target:{closest:selector=>selector==='[data-storyboard-scene]'?{dataset:{storyboardScene:'3'}}:null},stopPropagation(){}});
 assert.deepEqual(opened,[1,physicalPages(book).find(page=>page.sceneIndex===3).number]);dispose();assert.equal(host.listeners.size,0);
});

test('art-direction edits commit only editorial fields and presets append without replacing existing notes',()=>{
 const book=fixture(),before=JSON.stringify(book.scenes),host=container();let edits=0;const errors=[];
 const dispose=mountArtDirection(host,{getBook:()=>book,getSceneIndex:()=>2,onDraftChange:()=>edits++,toast:message=>errors.push(message)});
 host.listeners.get('input')({target:{dataset:{artDirection:'visualFocus'},value:'Show the helping hand.'},stopPropagation(){}});
 const field=host.querySelector('[data-art-direction="composition"]');field.value='Keep the basket at the left.';
 host.listeners.get('click')({target:{closest:()=>({dataset:{artPreset:'wide'}})},stopPropagation(){}});
 assert.equal(book.editorial.scenes[2].visualFocus,'Show the helping hand.');assert.equal(book.editorial.scenes[2].composition,'Keep the basket at the left.\n'+artDirectionPresets.wide.text);assert.equal(field.focused,true);
 assert.equal(edits,2);assert.equal(errors.length,0);assert.equal(JSON.stringify(book.scenes),before);
 assert.equal(appendArtDirection(field.value,'wide'),field.value);assert.throws(()=>appendArtDirection('x'.repeat(990),'wide'),/1,000/);assert.throws(()=>appendArtDirection('original','unknown'),/Choose/);
 dispose();assert.equal(host.listeners.size,0);
});

test('read-along screens follow book spreads and narrate visible current page text once',()=>{
 for(const layout of ['facing','overlay','single']){
  const book=fixture(layout);for(const [i,scene] of book.scenes.entries()){scene.text='Scene '+(i+1)+' current';scene.design.layers[0].text=scene.text;}
  book.scenes[0].design.layers.push({...book.scenes[0].design.layers[0],id:'hidden',hidden:true,text:'HIDDEN SENTINEL'});
  const before=JSON.stringify(book),model=buildReadAlongModel(book),numbers=model.screens.flatMap(screen=>screen.pageNumbers);
  assert.deepEqual(numbers,Array.from({length:book.format.pages},(_,i)=>i+1));assert.deepEqual(model.screens[0].pageNumbers,[1]);assert.deepEqual(model.screens[1].pageNumbers,[2,3]);assert.deepEqual(model.screens[2].pageNumbers,[4,5]);
  const all=model.screens.map(screen=>screen.text).join('\n');assert.equal(all.split('Scene 1 current').length-1,1);assert.ok(!all.includes('HIDDEN SENTINEL'));assert.equal(JSON.stringify(book),before);
  if(layout==='facing')assert.equal(model.screens.find(screen=>screen.pageNumbers.includes(4)).text,'Scene 1 current');
 }
});

test('local-only player requires explicit play and uses supplied word timing with pause, resume and stale callback protection',()=>{
 const synth=speech(),states=[],model={screens:[{label:'Page 1',text:'Hello small reader.'},{label:'Pages 2–3',text:'A second sentence.'}]};
 const player=createReadAlongController({model,synth,Utterance,onState:state=>states.push(state)});
 assert.deepEqual(player.voices(),[local]);assert.equal(synth.items.length,0);
 player.selectVoice(player.voiceKey(remote));assert.equal(player.play(),false);assert.equal(synth.items.length,0);
 player.selectVoice(player.voiceKey(local));assert.equal(player.play(),true);const first=synth.items[0];assert.equal(first.voice,local);assert.equal(first.rate,1);
 first.onboundary({name:'word',charIndex:6});assert.equal(player.getState().wordStart,6);assert.equal(player.getState().wordEnd,11);
 first.onboundary({name:'sentence',charIndex:12});assert.equal(player.getState().wordStart,6);
 player.pause();assert.equal(synth.pauses,1);assert.equal(player.getState().status,'paused');player.resume();assert.equal(synth.resumes,1);
 first.onend();assert.equal(synth.items[1].text,'A second sentence.');assert.equal(player.getState().screenIndex,1);
 player.stop();const count=states.length;first.onboundary({name:'word',charIndex:0});synth.items[1].onend();assert.equal(states.length,count);assert.equal(player.getState().status,'idle');
 player.dispose();assert.ok(synth.cancels>=3);
});

test('player chunk offsets stay aligned and reports lack of boundary events without inventing timing',()=>{
 const text=('word '.repeat(180)+'Last word.').trim(),synth=speech([local]);
 const player=createReadAlongController({model:{screens:[{label:'Page 1',text}]},synth,Utterance});player.selectVoice(player.voiceKey(local));player.play();
 assert.ok(synth.items[0].text.length<=600);synth.items[0].onend();assert.equal(player.getState().boundaries,false);assert.equal(player.getState().wordStart,null);
 const second=synth.items[1];second.onboundary({name:'word',charIndex:0});assert.equal(player.getState().wordStart,text.indexOf(second.text));assert.equal(player.getState().boundaries,true);second.onend();assert.equal(player.getState().status,'finished');
 const unavailable=createReadAlongController({model:{screens:[{label:'Page 1',text:'Visible words'}]}});assert.equal(unavailable.play(),false);assert.deepEqual(unavailable.voices(),[]);assert.match(unavailable.getState().message,/No local/);
});

test('read-along view exposes no remote voices, navigates without narration, and disposes speech and handlers',()=>{
 const host=container(),synth=speech([remote]);
 const cleanup=mountReadAlongView(host,{model:{title:'Book',screens:[{label:'Page 1',pageNumbers:[1],sceneNumbers:[],text:'Title'},{label:'Pages 2–3',pageNumbers:[2,3],sceneNumbers:[],text:'Next words'}]},renderSpread:index=>'<div>Spread '+index+'</div>',synth,Utterance});
 assert.equal(synth.items.length,0);assert.equal(host.querySelector('[data-readalong=play]').disabled,true);assert.match(host.querySelector('[data-readalong-availability]').textContent,/Remote browser voices are not offered/);
 host.listeners.get('click')({target:{closest:()=>({dataset:{readalong:'next'}})},stopPropagation(){}});assert.equal(host.querySelector('[data-readalong-page]').value,'1');assert.equal(synth.items.length,0);
 cleanup();assert.equal(host.listeners.size,0);assert.ok(synth.cancels>=2);
});

function assetFetch(calls){return async url=>{calls.push(url);const path=new URL(url).pathname;return new Response(path.endsWith('.txt')?'Fixture OFL license':new Uint8Array([1,2,3]),{headers:{'Content-Type':path.endsWith('.png')?'image/png':path.endsWith('.txt')?'text/plain':'font/ttf'}});};}
const pageRenderer=page=>`<div class="reader-leaf">${page.scene&&page.side==='art'&&!page.scene.design.image.hidden&&page.scene.image?'<img src="'+page.scene.image.url+'">':''}</div>`;

test('downloaded HTML embeds artwork and fonts, excludes private context, escapes script content and runs its embedded player',async()=>{
 const book=fixture(),calls=[];book.title='A </script><script>bad()</script> title';book.editorial=createEditorialDraft(book);book.editorial.sourcePacket.sourceNotes='PRIVATE SOURCE SENTINEL';
 book.scenes[0].image={url:'/assets/shared.png'};book.scenes[1].image={url:'/assets/shared.png'};
 const before=JSON.stringify(book),result=await buildReadAlongHtml(book,{renderPage:pageRenderer,fetchImpl:assetFetch(calls),origin:'http://127.0.0.1:4317',imageTransformer:async asset=>asset});
 assert.equal(result.assetCount,1);assert.equal(calls.filter(url=>url.includes('shared.png')).length,1);assert.equal(calls.length,11);assert.equal(JSON.stringify(book),before);
 assert.ok(result.html.includes('data:image/png;base64,AQID'));assert.equal((result.html.match(/data:font\/ttf;base64/g)||[]).length,8);assert.ok(!result.html.includes('PRIVATE SOURCE SENTINEL'));assert.ok(!result.html.includes('/assets/shared.png'));assert.ok(!result.html.includes('<script>bad()'));
 const script=result.html.match(/<script>([\s\S]*)<\/script>/)[1];new vm.Script(script);
 const host=container(),synth=speech([local]),listeners=new Map();vm.runInNewContext(script,{document:{getElementById:()=>host},window:{addEventListener:(type,fn)=>listeners.set(type,fn)},speechSynthesis:synth,SpeechSynthesisUtterance:Utterance});
 assert.match(host.innerHTML,/Read together/);assert.equal(synth.items.length,0);listeners.get('pagehide')();assert.ok(synth.cancels>0);
});

test('HTML export refuses outside assets and oversized editions without modifying the book',async()=>{
 const book=fixture();book.scenes[0].image={url:'https://outside.invalid/image.png'};
 await assert.rejects(buildReadAlongHtml(book,{renderPage:pageRenderer,fetchImpl:assetFetch([]),origin:'http://127.0.0.1:4317',imageTransformer:async asset=>asset}),/only artwork and fonts served by this studio/);
 book.scenes[0].image={url:'/assets/scene.png'};
 await assert.rejects(buildReadAlongHtml(book,{renderPage:pageRenderer,fetchImpl:assetFetch([]),origin:'http://127.0.0.1:4317',imageTransformer:async asset=>asset,maxBytes:2}),/download size limit/);
 assert.equal(book.scenes[0].image.url,'/assets/scene.png');
});

test('HTML export removes invisible content before rendering or fetching and bounds final embedded output bytes',async()=>{
 const book=fixture(),calls=[];book.scenes[0].design.layers[0].opacity=0;book.scenes[0].design.layers[0].text='INVISIBLE COPY';book.scenes[0].image={url:'/assets/invisible.png'};book.scenes[0].design.image.opacity=0;
 book.scenes[1].design.layers[0].hidden=true;book.scenes[1].design.layers[0].text='HIDDEN COPY';
 const before=JSON.stringify(book),renderPage=page=>page.scene?page.scene.design.layers.map(layer=>layer.text).join(''):'';
 const result=await buildReadAlongHtml(book,{renderPage,fetchImpl:assetFetch(calls),origin:'http://127.0.0.1:4317',imageTransformer:async asset=>asset});
 assert.ok(!result.html.includes('INVISIBLE COPY'));assert.ok(!result.html.includes('HIDDEN COPY'));assert.ok(!calls.some(url=>url.includes('invisible.png')));assert.equal(result.assetCount,0);assert.equal(JSON.stringify(book),before);assert.equal(result.htmlBytes,new TextEncoder().encode(result.html).byteLength);
 assert.ok(result.totalBytes<1000);assert.ok(result.htmlBytes>1000);
 await assert.rejects(buildReadAlongHtml(book,{renderPage,fetchImpl:assetFetch([]),origin:'http://127.0.0.1:4317',imageTransformer:async asset=>asset,maxBytes:1000}),/after embedding/);
});
