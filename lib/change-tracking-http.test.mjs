import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {mkdtemp,writeFile,readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {zipSync,strToU8} from 'fflate';
import {inspectProjectPackage,restoreProjectPackage} from './project-packages.mjs';
import {dependencyReport} from './change-tracking.mjs';

const app=fileURLToPath(new URL('../',import.meta.url));
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4fycFAAUdAkDkZFr5AAAAAElFTkSuQmCC';
async function freePort(){const socket=createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));return port;}

test('isolated HTTP lifecycle stamps artwork, preserves edit uncertainty, records save impact and restores exact dependency identities',{timeout:30000},async()=>{
 const dir=await mkdtemp(path.resolve(app,'../../work/dependency-http-')),envFile=path.join(dir,'offline.env'),port=await freePort();await writeFile(envFile,'OPENAI_API_KEY=offline-dependency-fixture-only\n');
 const boot=`globalThis.fetch=async(url,init)=>{if(!['https://api.openai.com/v1/images/edits','https://api.openai.com/v1/images/generations'].includes(url))throw new Error('External network forbidden by dependency test');const body=JSON.parse(init.body);if(!body.prompt)throw new Error('Missing image prompt');console.log('DEPENDENCY_FAKE_IMAGE');return new Response(JSON.stringify({data:[{b64_json:${JSON.stringify(png)}}]}),{status:200});};await import(${JSON.stringify(new URL('../server.mjs',import.meta.url).href)});`;
 const child=spawn(process.execPath,['--input-type=module','-e',boot],{cwd:app,env:{...process.env,PORT:String(port),SHUMI_DATA_DIR:dir,SHUMI_ENV_FILE:envFile,OPENAI_API_KEY:'',SHUMI_TEST_MODE:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});let stdout='',stderr='';child.stdout.on('data',value=>stdout+=value);child.stderr.on('data',value=>stderr+=value);
 const api=async(route,method='GET',body)=>{const response=await fetch('http://127.0.0.1:'+port+route,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)}),data=await response.json();assert.ok(response.ok,`${method} ${route}: ${response.status} ${JSON.stringify(data)}`);return data;};
 let book;
 const action=async(name,extra={})=>book=await api('/api/books/'+book.id+'/'+name,'POST',{revision:book.revision,...extra});
 const report=()=>api('/api/books/'+book.id+'/dependencies');
 const patch=async edit=>{const draft=structuredClone(book);edit(draft);book=await api('/api/books/'+book.id,'PATCH',{revision:book.revision,title:draft.title,scenes:draft.scenes,characterGuide:draft.characterGuide,...(draft.coverDesign?{coverDesign:draft.coverDesign}:{})});};
 try{
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error(stderr||'Isolated dependency server startup timeout')),8000);const ready=()=>{if(stdout.includes('Shumi Book Studio')){clearTimeout(timer);resolve();}};child.stdout.on('data',ready);child.once('exit',code=>{clearTimeout(timer);reject(new Error('Isolated server exited '+code+': '+stderr));});ready();});
  book=await api('/api/books','POST',{storyId:'tanakh-ruth',age:'5-7',style:'Soft watercolor',mode:'outline',layout:'overlay'});
  await action('characters');assert.equal((await report()).characters.status,'current');assert.equal(book.characterSheet.dependencyStamp.operation,'generated');
  await action('illustrate',{scene:1,quality:'draft'});await action('illustrate',{scene:4,quality:'draft'});assert.equal((await report()).scenes[3].status,'current');
  const original1=book.scenes[0].image.file;
  await patch(draft=>{draft.scenes[3].text='Ruth gathered the grain and carried it home to Naomi.';draft.scenes[3].design.layers.find(layer=>layer.id==='story').text=draft.scenes[3].text;draft.scenes[0].design.image.locked=true;});
  let findings=await report();assert.equal(findings.scenes[0].status,'current');assert.equal(findings.scenes[3].status,'stale');assert.equal(book.scenes[0].image.file,original1);assert.equal(book.scenes[0].design.image.locked,true);assert.ok(book.dependencyChanges.events.at(-1).affectedSceneIndices.includes(4));
  await action('edit-image',{scene:4,instruction:'Soften the light only.',quality:'draft'});assert.equal((await report()).scenes[3].status,'stale','small edit must retain earlier unresolved narrative change');
  await action('characters');assert.equal((await report()).characters.status,'current');assert.equal((await report()).scenes[0].status,'stale');
  await action('edit-characters',{instruction:'Clarify the shawl texture only.',quality:'draft'});assert.equal((await report()).characters.status,'current');
  const beforeUpload=(stdout.match(/DEPENDENCY_FAKE_IMAGE/g)||[]).length;
  await action('upload-reference',{png,originalName:'fixture-reference.png',originalType:'image/png',sourceWidth:1,sourceHeight:1});assert.equal(book.characterSheet.dependencyStamp.operation,'uploaded');assert.equal((await report()).characters.status,'current');assert.equal((stdout.match(/DEPENDENCY_FAKE_IMAGE/g)||[]).length,beforeUpload,'direct upload makes no provider request');
  await action('illustrate',{scene:4,quality:'draft'});await action('edit-image',{scene:4,instruction:'Clarify the basket texture only.',quality:'draft'});assert.equal((await report()).scenes[3].status,'current');
  const instruction='Use a lower view of the same gathering scene.',baseBrief=book.scenes[3].art;
  const takes=await api('/api/books/'+book.id+'/takes','POST',{revision:book.revision,scene:4,kind:'image',instruction}),take=takes.takes[0];
  assert.equal(JSON.parse(take.value.dependencyStamp.inputs.brief),baseBrief);assert.ok(take.value.dependencyStamp.requestOverrides.brief.includes(instruction));
  book=await api('/api/books/'+book.id+'/takes/'+take.id+'/apply','POST',{revision:book.revision,choice:'candidate'});assert.equal((await report()).scenes[3].status,'current','candidate uses generation-time base inputs, not a temporary override as saved brief');
  const files={'book.json':strToU8(JSON.stringify(book))};for(const name of await readdir(path.join(dir,'assets')))if(name.endsWith('.png'))files['assets/'+name]=await readFile(path.join(dir,'assets',name));
  files['release-manifest.json']=strToU8(JSON.stringify({bookId:book.id,revision:book.revision,files:Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,{bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}]))}));
  const restored=restoreProjectPackage(inspectProjectPackage(zipSync(files))).book;assert.notEqual(restored.scenes[3].image.file,book.scenes[3].image.file);assert.equal(dependencyReport(restored).scenes[3].status,'current');assert.equal(dependencyReport(restored).scenes[0].status,'stale','import does not reset unresolved source history');
  await patch(draft=>draft.scenes[3].art+=' Keep the path in the distance.');assert.equal((await report()).scenes[3].status,'stale');
  const resource=await api('/api/resources/casts','POST',{bookId:book.id,revision:book.revision,name:'Dependency fixture cast'});await action('apply-resource',{resourceId:resource.id});assert.equal(book.characterSheet.dependencyStamp.operation,'uploaded');assert.equal((await report()).characters.status,'current');assert.equal((await report()).scenes[0].status,'stale');
  assert.equal((stdout.match(/DEPENDENCY_FAKE_IMAGE/g)||[]).length,9);assert.ok(book.dependencyChanges.events.length>=8);assert.equal(book.scenes[0].image.file,original1);assert.equal(book.scenes[0].design.image.locked,true);
  const disk=JSON.parse(await readFile(path.join(dir,'library',book.id+'.json'),'utf8'));assert.deepEqual(disk.dependencyChanges,book.dependencyChanges);
 }finally{if(child.exitCode===null){const exited=new Promise(resolve=>child.once('exit',resolve));child.kill();await exited;}}
});
