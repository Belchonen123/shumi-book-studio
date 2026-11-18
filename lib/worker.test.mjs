import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {DatabaseSync} from 'node:sqlite';
import worker from '../dist/server/index.js';
const sqlite=new DatabaseSync(':memory:');sqlite.exec(await readFile(new URL('../drizzle/0000_nosy_khan.sql',import.meta.url),'utf8'));
const DB={
 prepare(sql){
  const statement=sqlite.prepare(sql);
  return {bind(...params){
   return {
    async first(){return statement.get(...params)||null;},
    async all(){return {results:statement.all(...params)};},
    async run(){const r=statement.run(...params);return {meta:{changes:Number(r.changes)}};}
   };
  }};
 }
};
const art=new Map(),BUCKET={async put(k,bytes,options){art.set(k,{bytes,customMetadata:options.customMetadata});},async get(k){const v=art.get(k);return v?{...v,async arrayBuffer(){return v.bytes}}:null;}};
const env={DB,BUCKET},origin='https://shumi.test';
async function call(path,method='GET',body,user){return worker.fetch(new Request(origin+path,{method,headers:{...(user?{'oai-authenticated-user-id':user}:{}),...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined}),env);}
test('public catalogue works while anonymous writes and private files are blocked',async()=>{assert.equal((await call('/api/catalog')).status,200);assert.equal((await call('/api/books','POST',{})).status,401);assert.equal((await call('/.env.local')).status,404);const health=await (await call('/api/health')).json();assert.equal(health.deployment,'sites');assert.equal(health.aiConfigured,false);assert.equal(health.signedIn,false);});
test('real SQLite queries isolate book records by authenticated owner',async()=>{const response=await call('/api/books','POST',{storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'facing'},'alice');assert.equal(response.status,200);const event=JSON.parse((await response.text()).trim()),book=event.data;assert.ok(book.id);assert.equal((await call('/api/books/'+book.id,'GET',null,'alice')).status,200);assert.equal((await call('/api/books/'+book.id,'GET',null,'bob')).status,404);assert.equal((await (await call('/api/books','GET',null,'bob')).json()).length,0);const input={revision:book.revision,title:book.title,scenes:book.scenes,author:'QA',imprint:'QA',checks:book.checks};assert.equal((await call('/api/books/'+book.id,'PATCH',input,'alice')).status,200);assert.equal((await call('/api/books/'+book.id,'PATCH',input,'alice')).status,409);});
test('artwork cannot be read by a different owner',async()=>{art.set('art/example.png',{bytes:new Uint8Array([1,2]),customMetadata:{owner:'alice'}});assert.equal((await call('/assets/example.png','GET',null,'alice')).status,200);assert.equal((await call('/assets/example.png','GET',null,'bob')).status,404);assert.equal((await call('/assets/example.png')).status,401);});
test('cross-origin writes are refused and browser secrets are not stored by health',async()=>{const r=await worker.fetch(new Request(origin+'/api/books',{method:'POST',headers:{origin:'https://unrelated.test','oai-authenticated-user-id':'alice'},body:'{}'}),env);assert.equal(r.status,403);const h=await worker.fetch(new Request(origin+'/api/health',{headers:{'x-shumi-openai-key':'test-not-a-real-credential'}}),env);const text=await h.text();assert.ok(!text.includes('test-not-a-real-credential'));});
test('AI key travels in the request body, is forwarded only to OpenAI, and is not echoed',async()=>{
 const sentinel='test-only-not-a-real-openai-api-key';const originalFetch=globalThis.fetch;
 try{globalThis.fetch=async(url,init)=>{assert.equal(url,'https://api.openai.com/v1/models/gpt-4.1-mini');assert.equal(init.headers.Authorization,'Bearer '+sentinel);return new Response('{}',{status:200});};
 const response=await call('/api/key-check','POST',{apiKey:sentinel},'alice');assert.equal(response.status,200);assert.equal((await response.json()).connected,true);
 assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM books WHERE content LIKE ?').get('%'+sentinel+'%').n,0);
 const missing=await call('/api/key-check','POST',{},'alice');assert.equal(missing.status,400);
 }finally{globalThis.fetch=originalFetch;}
});
