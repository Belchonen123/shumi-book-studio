import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {zipSync} from 'fflate';
import {makeBook,options} from './core.mjs';
const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),work=path.resolve(app,'../../work');
async function port(){const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const p=s.address().port;await new Promise(r=>s.close(r));return p;}
test('local publisher resources preview exact revisions, protect locks, persist directions and survive portable restoration without AI',{timeout:15000},async()=>{
 const data=await mkdtemp(path.join(work,'publisher-style-http-')),library=path.join(data,'library'),env=path.join(data,'empty.env');await Promise.all([mkdir(library),writeFile(env,'')]);
 const settings={storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'overlay'},locked=makeBook(options(settings)),unlocked=makeBook(options(settings));locked.scenes[0].design.layers[0].locked=true;await Promise.all([locked,unlocked].map(b=>writeFile(path.join(library,b.id+'.json'),JSON.stringify(b))));
 const origin='http://127.0.0.1:'+await port();let log='';const child=spawn(process.execPath,['--input-type=module','-e',`globalThis.fetch=async()=>{throw new Error('Unexpected provider call');};await import(${JSON.stringify(new URL('../server.mjs',import.meta.url).href)});`],{cwd:app,env:{...process.env,PORT:origin.split(':').at(-1),SHUMI_DATA_DIR:data,SHUMI_ENV_FILE:env,OPENAI_API_KEY:''},windowsHide:true,stdio:['ignore','pipe','pipe']});child.stdout.on('data',b=>log+=b);child.stderr.on('data',b=>log+=b);
 const api=async(route,method='GET',body)=>{const response=await fetch(origin+route,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});return {status:response.status,data:await response.json()};};
 try{
  for(let i=0;!log.includes('Shumi Book Studio');i++){if(child.exitCode!==null||i>200)throw new Error(log||'Server fixture did not start');await new Promise(r=>setTimeout(r,20));}
  assert.equal((await api('/api/health')).data.aiConfigured,false);
  const guide={name:'Kind voices',voice:'Warm and concrete.',vocabulary:'Consistent object names.',avoid:'Repeated abstract morals.',artDirection:'Historically grounded watercolor.',series:'Kind voices series',typography:{font:'Source Sans 3',size:28,color:'#223344'}},saved=await api('/api/resources/styles','POST',guide);assert.equal(saved.status,201,JSON.stringify(saved));assert.equal((await api('/api/resources/'+saved.data.id)).data.guide.voice,guide.voice);assert.equal((await api('/api/resources')).data.length,1);
  assert.equal((await api('/api/resources/styles','POST',{...guide,typography:{...guide.typography,size:999}})).status,400);
  const route='/api/books/'+locked.id,input={revision:1,resourceId:saved.data.id,applyTypography:true},preview=await api(route+'/preview-resource','POST',input);assert.equal(preview.status,200);assert.equal(preview.data.changedTextLayers,12);assert.equal(preview.data.lockedTextLayers,1);assert.equal(preview.data.canApply,false);assert.equal((await api(route)).data.revision,1);
  assert.equal((await api(route+'/apply-resource','POST',input)).status,409);assert.equal((await api(route)).data.revision,1);
  const directionOnly=await api(route+'/apply-resource','POST',{...input,applyTypography:false});assert.equal(directionOnly.status,200);assert.equal(directionOnly.data.revision,2);assert.deepEqual(directionOnly.data.scenes,locked.scenes);assert.match(directionOnly.data.editorial.sourcePacket.houseStyle,/Kind voices/);assert.equal((await api(route+'/preview-resource','POST',input)).status,409);assert.equal((await api(route+'/apply-resource','POST',input)).status,409);
  const route2='/api/books/'+unlocked.id,p2=await api(route2+'/preview-resource','POST',input);assert.equal(p2.data.canApply,true);assert.equal(p2.data.changedTextLayers,12);assert.equal(p2.data.lockedTextLayers,0);const applied=await api(route2+'/apply-resource','POST',input);assert.equal(applied.status,200);assert.equal(applied.data.revision,2);assert.equal(applied.data.scenes[0].design.layers[0].font,'Source Sans 3');assert.deepEqual(applied.data.scenes.map(s=>s.text),unlocked.scenes.map(s=>s.text));assert.equal((await api(route2+'/versions')).data.length,2);
  const persisted=JSON.parse(await readFile(path.join(library,unlocked.id+'.json'),'utf8')),archive=zipSync({'book.json':Buffer.from(JSON.stringify(persisted))});const response=await fetch(origin+'/api/import/project',{method:'POST',headers:{'Content-Type':'application/zip'},body:archive}),imported=await response.json();assert.equal(response.status,201,JSON.stringify(imported));assert.notEqual(imported.book.id,unlocked.id);assert.equal(imported.book.editorial.sourcePacket.houseStyle,persisted.editorial.sourcePacket.houseStyle);assert.equal(imported.book.scenes[0].design.layers[0].font,'Source Sans 3');assert.ok(Object.values(imported.book.checks).every(v=>!v));assert.ok(!log.includes('Unexpected provider call'));
 }finally{if(child.exitCode===null){const done=new Promise(r=>child.once('exit',r));child.kill();await done;}}
});
