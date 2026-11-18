import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';import {DatabaseSync} from 'node:sqlite';
const {default:worker}=await import(process.env.SHUMI_TEST_SOURCE==='1'?'../worker/index.mjs':'../dist/server/index.js');
const sqlite=new DatabaseSync(':memory:');sqlite.exec(await readFile(new URL('../drizzle/0000_nosy_khan.sql',import.meta.url),'utf8'));
let afterJobInsert=null;
const DB={
 prepare(sql){
  const statement=sqlite.prepare(sql);
  return {bind(...params){
   return {
    async first(){return statement.get(...params)||null;},
    async all(){return {results:statement.all(...params)};},
    async run(){const r=statement.run(...params);if(sql.startsWith('INSERT INTO jobs')&&afterJobInsert){const hook=afterJobInsert;afterJobInsert=null;hook();}return {meta:{changes:Number(r.changes)}};}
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

async function outline(owner){const r=await call('/api/books','POST',{storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'facing'},owner);return JSON.parse((await r.text()).trim()).data;}
test('artwork requires a revision and rechecks it after locking, before a billable provider call',async()=>{
 const owner='revision-test',book=await outline(owner),previousFetch=globalThis.fetch;let calls=0;
 globalThis.fetch=async()=>{calls++;throw new Error('No provider request should occur.');};
 try{
  const missing=await call('/api/books/'+book.id+'/characters','POST',{apiKey:'test-only-offline-api-key'},owner);assert.equal(missing.status,409);
  afterJobInsert=()=>{const next={...book,revision:2};sqlite.prepare('UPDATE books SET revision = ?, content = ? WHERE id = ?').run(2,JSON.stringify(next),book.id);};
  const response=await call('/api/books/'+book.id+'/characters','POST',{revision:1,apiKey:'test-only-offline-api-key'},owner),event=JSON.parse((await response.text()).trim());
  assert.equal(event.status,409);assert.match(event.error,/book changed/i);assert.equal(calls,0);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM jobs WHERE book_id = ? AND status = 'running'").get(book.id).n,0);
 }finally{globalThis.fetch=previousFetch;afterJobInsert=null;}
});
test('an in-progress image request blocks a competing save and preserves the winning revision',async()=>{
 const owner='concurrency-test',book=await outline(owner),previousFetch=globalThis.fetch;
 let release,started;const entered=new Promise(r=>started=r),gate=new Promise(r=>release=r);
 globalThis.fetch=async()=>{started();await gate;return new Response(JSON.stringify({data:[{b64_json:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWb0AAAAASUVORK5CYII='}]}),{status:200});};
 try{
  const image=await call('/api/books/'+book.id+'/characters','POST',{revision:1,apiKey:'test-only-offline-api-key'},owner);await entered;
  const attempted=await call('/api/books/'+book.id,'PATCH',{revision:1,title:book.title+' competing edit',scenes:book.scenes},owner);assert.equal(attempted.status,409);
  release();const event=JSON.parse((await image.text()).trim());assert.equal(event.data.revision,2);assert.equal(event.data.title,book.title);
  const saved=await (await call('/api/books/'+book.id,'GET',null,owner)).json();assert.equal(saved.revision,2);assert.ok(saved.characterSheet.file);
 }finally{release();globalThis.fetch=previousFetch;}
});

test('owned scene rewriting forwards the requested edit once and leaves saved manuscript unchanged',async()=>{
 const owner='scene-rewrite-test',book=await outline(owner),previousFetch=globalThis.fetch;let calls=0;
 globalThis.fetch=async(url,init)=>{calls++;assert.equal(url,'https://api.openai.com/v1/responses');const payload=JSON.parse(init.body);assert.match(payload.input[0].content[0].text,/Make this gentler to read aloud/);assert.match(payload.input[0].content[0].text,/source/);return new Response(JSON.stringify({status:'completed',model:'offline-test',output:[{content:[{type:'output_text',text:'Ruth walked beside Naomi.'}]}]}));};
 try{
  const input={apiKey:'test-only-offline-api-key',target:'sceneText',scene:1,current:book.scenes[0].text,instruction:'Make this gentler to read aloud'};
  const response=await call('/api/books/'+book.id+'/suggest','POST',input,owner),event=JSON.parse((await response.text()).trim());assert.equal(event.data.suggestion,'Ruth walked beside Naomi.');assert.equal(calls,1);
  const saved=await (await call('/api/books/'+book.id,'GET',null,owner)).json();assert.equal(saved.revision,book.revision);assert.equal(saved.scenes[0].text,book.scenes[0].text);
  assert.equal((await call('/api/books/'+book.id+'/suggest','POST',{...input,scene:99},owner)).status,400);assert.equal((await call('/api/books/'+book.id+'/suggest','POST',input,'someone-else')).status,404);assert.equal(calls,1);
 }finally{globalThis.fetch=previousFetch;}
});

test('layout conversion persists the page count and staged designs while retaining manuscript and artwork',async()=>{
 const owner='layout-test',book=await outline(owner);book.scenes[0].image={file:book.id+'-1-11111111-1111-4111-a111-111111111111.png',reference:'reference.png',width:1024,height:1024};book.checks={editorial:true,tradition:true,rights:true,metadata:true};
 sqlite.prepare('UPDATE books SET content = ? WHERE id = ?').run(JSON.stringify(book),book.id);let saved=book;
 const input=(layout,extra={})=>({revision:saved.revision,title:saved.title,scenes:saved.scenes,layout,...extra});
 assert.equal((await call('/api/books/'+book.id,'PATCH',input('__proto__'),owner)).status,400);assert.equal((await call('/api/books/'+book.id,'PATCH',input('overlay',{format:{pages:32}}),owner)).status,400);
 for(const layout of ['overlay','single','facing']){
  const staged=structuredClone(saved.scenes);staged[0].design.layers[0].side=layout==='facing'?'text':'art';
  const response=await call('/api/books/'+book.id,'PATCH',input(layout,{scenes:staged}),owner);assert.equal(response.status,200);saved=await response.json();assert.equal(saved.layout,layout);assert.equal(saved.format.pages,layout==='overlay'?24:32);assert.deepEqual(saved.scenes[0].image,book.scenes[0].image);assert.deepEqual(saved.scenes.map(s=>s.text),book.scenes.map(s=>s.text));assert.equal(saved.scenes[0].design.layers[0].side,staged[0].design.layers[0].side);assert.ok(Object.values(saved.checks).every(v=>!v));
 }
 const omitted=input(undefined);delete omitted.layout;const unchanged=await (await call('/api/books/'+book.id,'PATCH',omitted,owner)).json();assert.equal(unchanged.layout,'facing');
});
