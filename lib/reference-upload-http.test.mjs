import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,readdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {makeBook,options} from './core.mjs';
import worker from '../worker/index.mjs';

const app=fileURLToPath(new URL('../',import.meta.url)),work=path.resolve(app,'../../work');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC','base64');
function fixture(){const b=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',layout:'facing',mode:'ai'})),oldReference=b.id+'-characters-'+randomUUID()+'.png';b.characterSheet={file:oldReference,url:'/assets/'+oldReference,width:1,height:1};b.scenes[0].image={file:b.id+'-1-'+randomUUID()+'.png',url:'/assets/old.png',reference:oldReference,width:1,height:1};b.provenance.images='AI-generated artwork';b.checks={editorial:true,tradition:true,rights:true,metadata:true};return b;}
const upload=revision=>({revision,png:png.toString('base64'),originalName:'C:\\pictures\\my-cast.png',originalType:'image/jpeg',sourceWidth:1,sourceHeight:1});
async function freePort(){const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));return port;}

test('local upload saves immutable PNG/reference history, rejects stale and concurrent writes, and never calls AI',{timeout:15000},async()=>{
 const data=await mkdtemp(path.join(work,'reference-http-fixture-')),envFile=path.join(data,'empty.env');await Promise.all([mkdir(path.join(data,'library')),mkdir(path.join(data,'assets'))]);await writeFile(envFile,'');const before=fixture();await writeFile(path.join(data,'library',before.id+'.json'),JSON.stringify(before));for(const file of [before.characterSheet.file,before.scenes[0].image.file])await writeFile(path.join(data,'assets',file),png);
 const port=await freePort(),bootstrap=`globalThis.fetch=async()=>{console.log('UNEXPECTED_PROVIDER_CALL');throw new Error('Provider disabled for upload test');};await import(${JSON.stringify(new URL('../server.mjs',import.meta.url).href)});`;
 const child=spawn(process.execPath,['--input-type=module','-e',bootstrap],{cwd:app,env:{...process.env,PORT:String(port),SHUMI_DATA_DIR:data,SHUMI_ENV_FILE:envFile,OPENAI_API_KEY:''},windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>output+=v);
 const api=async(route,method='GET',body)=>{const response=await fetch('http://127.0.0.1:'+port+route,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});return {status:response.status,body:await response.json()};};
 try{
  for(let i=0;i<300&&!output.includes('Shumi Book Studio');i++){if(child.exitCode!==null)throw new Error(output);await new Promise(r=>setTimeout(r,10));}assert.match(output,/Shumi Book Studio/);
  const route='/api/books/'+before.id+'/upload-reference',saved=await api(route,'POST',upload(1));assert.equal(saved.status,200,JSON.stringify(saved.body));const book=saved.body;assert.equal(book.revision,2);assert.equal(book.characterSheet.model,'user-upload');assert.equal(book.characterSheet.originalName,'my-cast.png');assert.equal(book.characterHistory[0].file,before.characterSheet.file);assert.deepEqual(book.scenes[0].image,before.scenes[0].image);assert.ok(Object.values(book.checks).every(v=>!v));assert.match(book.provenance.images,/AI-generated artwork.*User-uploaded/);assert.deepEqual(await readFile(path.join(data,'assets',book.characterSheet.file)),png);
  assert.equal((await api(route,'POST',upload(1))).status,409);assert.equal((await api(route,'POST',{...upload(2),png:'AAAA'})).status,400);assert.equal((await readdir(path.join(data,'assets'))).length,3);
  const concurrent=await Promise.all([api(route,'POST',upload(2)),api(route,'POST',upload(2))]);assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);assert.equal((await api('/api/books/'+before.id)).body.revision,3);assert.equal((await readdir(path.join(data,'assets'))).length,4);assert.ok(!output.includes('UNEXPECTED_PROVIDER_CALL'));
 }finally{if(child.exitCode===null){const stopped=new Promise(r=>child.once('exit',r));child.kill();await stopped;}}
});

test('Worker upload requires ownership and revision but no API key, and never sends source bytes to AI',async()=>{
 const sqlite=new DatabaseSync(':memory:');sqlite.exec(await readFile(new URL('../drizzle/0000_nosy_khan.sql',import.meta.url),'utf8'));
 const DB={prepare(sql){const statement=sqlite.prepare(sql);return {bind(...args){return {async first(){return statement.get(...args)||null;},async all(){return {results:statement.all(...args)};},async run(){return {meta:{changes:Number(statement.run(...args).changes)}};}};}};}};
 const art=new Map(),BUCKET={async put(key,bytes,opts){art.set(key,{bytes,customMetadata:opts.customMetadata});},async get(key){const item=art.get(key);return item?{...item,async arrayBuffer(){return item.bytes}}:null;}};
 const before=fixture();sqlite.prepare('INSERT INTO books (id,owner,title,revision,content,updated_at) VALUES (?,?,?,?,?,?)').run(before.id,'alice',before.title,1,JSON.stringify(before),before.updatedAt);
 const previous=globalThis.fetch;let providerCalls=0;globalThis.fetch=async()=>{providerCalls++;throw new Error('Provider disabled');};
 const call=async(user,body)=>worker.fetch(new Request('https://studio.test/api/books/'+before.id+'/upload-reference',{method:'POST',headers:{'Content-Type':'application/json','oai-authenticated-user-id':user},body:JSON.stringify(body)}),{DB,BUCKET});
 try{
  assert.equal((await call('bob',upload(1))).status,404);const response=await call('alice',upload(1));assert.equal(response.status,200);const saved=await response.json();assert.equal(saved.revision,2);assert.equal(saved.characterHistory[0].file,before.characterSheet.file);assert.deepEqual(saved.scenes[0].image,before.scenes[0].image);assert.equal(art.get('art/'+saved.characterSheet.file).customMetadata.owner,'alice');assert.equal((await call('alice',upload(1))).status,409);assert.equal((await call('alice',{...upload(2),png:'AAAA'})).status,400);assert.equal(art.size,1);assert.equal(providerCalls,0);
 }finally{globalThis.fetch=previous;sqlite.close();}
});
