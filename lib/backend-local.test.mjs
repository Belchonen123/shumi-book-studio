import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import http from 'node:http';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const app=fileURLToPath(new URL('../',import.meta.url));
const work=path.resolve(app,'../../work');
async function freePort(){const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const {port}=socket.address();await new Promise(r=>socket.close(r));return port;}
function partialPost(port,route,value){
 let request;const body=JSON.stringify(value);
 const response=new Promise((resolve,reject)=>{
  request=http.request({hostname:'127.0.0.1',port,path:route,method:'POST',headers:{'Content-Type':'application/json','Content-Length':Buffer.byteLength(body)}},res=>{
   let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(text)}));
  });request.on('error',reject);request.write(body.slice(0,-1));
 });
 return {response,finish:()=>request.end(body.slice(-1))};
}

test('local artwork mutations enforce revisions and serialize requests whose bodies arrive together', {timeout:15000}, async()=>{
 const scratch=await mkdtemp(path.join(work,'backend-fixture-')),envFile=path.join(scratch,'test.env'),port=await freePort();
 await writeFile(envFile,'OPENAI_API_KEY=test-only-offline-placeholder-key\n');
 const bootstrap=`globalThis.fetch=async()=>{console.log('MOCK_IMAGE_REQUEST');await new Promise(r=>setTimeout(r,250));return new Response(JSON.stringify({data:[{b64_json:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWb0AAAAASUVORK5CYII='}]}),{status:200});};await import(${JSON.stringify(new URL('../server.mjs',import.meta.url).href)});`;
 const child=spawn(process.execPath,['--input-type=module','-e',bootstrap],{cwd:app,env:{...process.env,PORT:String(port),SHUMI_DATA_DIR:scratch,SHUMI_ENV_FILE:envFile,OPENAI_API_KEY:''},windowsHide:true,stdio:['ignore','pipe','pipe']});
 let output='',errors='';child.stdout.on('data',v=>output+=v);child.stderr.on('data',v=>errors+=v);
 const origin='http://127.0.0.1:'+port;
 const call=async(route,method='GET',body)=>fetch(origin+route,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});
 try{
  await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(new Error('Isolated test server did not start: '+errors)),5000);child.stdout.on('data',()=>{if(output.includes('Shumi Book Studio')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Test server exited '+code+': '+errors));});});
  let book=await (await call('/api/books','POST',{storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'facing'})).json();
  assert.equal((await call('/api/books/'+book.id+'/characters','POST',{})).status,409);
  const route='/api/books/'+book.id+'/characters';
  const a=partialPost(port,route,{revision:book.revision}),b=partialPost(port,route,{revision:book.revision});
  a.finish();b.finish();const responses=await Promise.all([a.response,b.response]);assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
  book=(responses.find(r=>r.status===200)).body;assert.equal(book.revision,2);assert.equal(book.characterSheet.width,1);assert.equal(book.characterSheet.height,1);
  assert.equal((await call(route,'POST',{revision:1})).status,409);
  const sceneRoute='/api/books/'+book.id+'/illustrate';
  const c=partialPost(port,sceneRoute,{revision:2,scene:1,quality:'draft'}),d=partialPost(port,sceneRoute,{revision:2,scene:2,quality:'draft'});
  c.finish();d.finish();const scenes=await Promise.all([c.response,d.response]);assert.deepEqual(scenes.map(r=>r.status).sort(),[200,409]);
  const saved=await (await call('/api/books/'+book.id)).json();assert.equal(saved.revision,3);assert.equal(saved.scenes.filter(s=>s.image).length,1);
  const health=await (await call('/api/health')).json();assert.deepEqual(health.activeOperations,{books:0,images:0,manuscripts:0,imports:0});
  assert.equal((output.match(/MOCK_IMAGE_REQUEST/g)||[]).length,2);
 }finally{child.kill();await new Promise(resolve=>child.once('exit',resolve));}
});
