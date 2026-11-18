import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {zipSync,strToU8} from 'fflate';
import {makeBook,options} from './core.mjs';
import {inspectProjectPackage,restoreProjectPackage} from './project-packages.mjs';
import {defaultCoverDesign,coverPlan} from '../public/cover-model.js';
import {validateCoverDesign} from './cover-design.mjs';
import {physicalPages} from '../public/page-model.js';
import {spawn} from 'node:child_process';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const app=fileURLToPath(new URL('../',import.meta.url));
const fixture=(sceneCount=28,layout='overlay')=>makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',sceneCount,layout}));
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4fycFAAUdAkDkZFr5AAAAAElFTkSuQmCC','base64');
function archive(book,additional={}){const files={'book.json':strToU8(JSON.stringify(book)),...additional};files['release-manifest.json']=strToU8(JSON.stringify({bookId:book.id,revision:book.revision,files:Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,{bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}]))}));return zipSync(files);}

test('28-scene projects preserve final scenes, cover choice and actual page geometry through manifest-verified restoration',()=>{
 const book=fixture();book.scenes[27].text='The final scene remains independently editable after restoration.';book.scenes[27].design.layers.find(x=>x.id==='story').text=book.scenes[27].text;book.scenes[27].image={file:'final-scene.png',url:'/assets/final-scene.png',width:1,height:1};book.coverDesign=defaultCoverDesign(book);book.coverDesign.image.scene=28;
 assert.equal(physicalPages(book).length,40);assert.equal(validateCoverDesign(book.coverDesign,book).image.scene,28);assert.equal(coverPlan(book).image.asset.file,'final-scene.png');
 const inspected=inspectProjectPackage(archive(book,{'assets/final-scene.png':png})),restored=restoreProjectPackage(inspected).book;
 assert.equal(inspected.summary.manifestVerified,true);assert.equal(restored.sceneCount,28);assert.equal(restored.scenes.length,28);assert.equal(restored.format.pages,40);assert.equal(restored.scenes[27].text,book.scenes[27].text);assert.deepEqual(restored.scenes[27].design,book.scenes[27].design);assert.equal(restored.coverDesign.image.scene,28);assert.ok(restored.scenes[27].image.file!==book.scenes[27].image.file);assert.equal(coverPlan(restored).image.asset.file,restored.scenes[27].image.file);
 assert.throws(()=>validateCoverDesign({...book.coverDesign,image:{...book.coverDesign.image,scene:29}},book),/Invalid cover design/);
});

test('import rejects contradictory scene-count metadata or missing scene purposes, but accepts legacy omitted length',()=>{
 const book=fixture();book.sceneCount=12;assert.throws(()=>inspectProjectPackage(archive(book)),/length must match/);
 const invalid=fixture();invalid.storyCraft={storyPromise:'A promise',emotionalArc:'An arc',readAloudNotes:'Read aloud',scenePurposes:Array(12).fill('A purpose')};assert.throws(()=>inspectProjectPackage(archive(invalid)),/one purpose for each/);
 const legacy=fixture(12);delete legacy.sceneCount;const restored=restoreProjectPackage(inspectProjectPackage(archive(legacy))).book;assert.equal(restored.sceneCount,12);assert.equal(restored.scenes.length,12);
});

test('local server saves scene28, rejects truncation and validates late-scene actions before any provider request',{timeout:20000},async()=>{
 const dir=await mkdtemp(path.resolve(app,'../../work/long-book-http-')),envFile=path.join(dir,'offline.env');await writeFile(envFile,'');
 const boot=`globalThis.fetch=async()=>{throw new Error('Provider access forbidden in length integration test');};await import(${JSON.stringify(new URL('../server.mjs',import.meta.url).href)});`;
 // Ask the OS for a free port, then pass that exact number to the existing server.
 const {createServer}=await import('node:net');const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 const child=spawn(process.execPath,['--input-type=module','-e',boot],{cwd:app,env:{...process.env,PORT:String(port),SHUMI_DATA_DIR:dir,SHUMI_ENV_FILE:envFile,OPENAI_API_KEY:'',SHUMI_TEST_MODE:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});let log='',errors='';child.stdout.on('data',b=>log+=b);child.stderr.on('data',b=>errors+=b);
 const request=async(route,method='GET',body)=>{const response=await fetch('http://127.0.0.1:'+port+route,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:response.status,value:await response.json()};};
 try{
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error(errors||'Isolated server startup timeout')),6000);child.stdout.on('data',()=>{if(log.includes('Shumi Book Studio')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Server exited '+code));});});
  const created=await request('/api/books','POST',{storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',sceneCount:28,layout:'overlay'});assert.equal(created.status,201);let book=created.value;assert.equal(book.scenes.length,28);
  const scenes=structuredClone(book.scenes);scenes[27].text='This is the saved final scene, beyond the original twelve-scene limit.';scenes[27].design.layers.find(x=>x.id==='story').text=scenes[27].text;
  const payload={revision:book.revision,title:book.title,scenes,sceneCount:28};let response=await request('/api/books/'+book.id,'PATCH',payload);assert.equal(response.status,200,JSON.stringify(response.value));book=response.value;assert.equal(book.scenes[27].text,scenes[27].text);
  assert.equal((await request('/api/books/'+book.id,'PATCH',{...payload,revision:book.revision,scenes:scenes.slice(0,12)})).status,400);assert.equal((await request('/api/books/'+book.id,'PATCH',{...payload,revision:book.revision,sceneCount:12})).status,400);
  for(const target of ['sceneText','art','imageEdit'])for(const scene of [0,29,1.5]){response=await request('/api/books/'+book.id+'/suggest','POST',{scene,target,instruction:'Make this clear.'});assert.equal(response.status,400);assert.match(response.value.error,/existing scene/);}
  response=await request('/api/books/'+book.id+'/illustrate','POST',{scene:28,quality:'draft',revision:book.revision});assert.equal(response.status,400);assert.match(response.value.error,/reference sheet first/);
  response=await request('/api/books/'+book.id+'/illustrate','POST',{scene:29,quality:'draft',revision:book.revision});assert.equal(response.status,400);assert.match(response.value.error,/existing scene/);
  const saved=(await request('/api/books/'+book.id)).value;assert.equal(saved.revision,book.revision);assert.equal(saved.scenes.length,28);assert.equal(saved.format.pages,40);
 }finally{child.kill();await new Promise(resolve=>child.once('exit',resolve));}
});
