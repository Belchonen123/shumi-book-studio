import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {mkdtemp,readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import path from 'node:path';

const app=fileURLToPath(new URL('../',import.meta.url));
async function fixture(){
 const directory=await mkdtemp(path.resolve(app,'../../work/book-management-')),envFile=path.join(directory,'offline.env');
 await writeFile(envFile,'OPENAI_API_KEY=offline-fixture-not-a-real-key\n');
 const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 // All provider calls stay inside the child process and return a tiny synthetic PNG.
 const boot=`globalThis.fetch=async()=>{console.log('MOCK_PROVIDER');await new Promise(r=>setTimeout(r,300));return new Response(JSON.stringify({data:[{b64_json:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWb0AAAAASUVORK5CYII='}]}));};await import(${JSON.stringify(new URL('../server.mjs',import.meta.url).href)});`;
 let child,log='';
 async function start(){
  child=spawn(process.execPath,['--input-type=module','-e',boot],{cwd:app,env:{...process.env,PORT:String(port),SHUMI_DATA_DIR:directory,SHUMI_ENV_FILE:envFile,OPENAI_API_KEY:'',SHUMI_TEST_MODE:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});
  await new Promise((resolve,reject)=>{let current='',errors='';const timer=setTimeout(()=>reject(new Error(errors||'Fixture did not start')),7000);child.stderr.on('data',b=>errors+=b);child.stdout.on('data',b=>{current+=b;log+=b;if(current.includes('Shumi Book Studio')){clearTimeout(timer);resolve();}});child.once('exit',code=>{clearTimeout(timer);reject(new Error('Fixture exited '+code+': '+errors));});});
 }
 async function stop(){if(child&&child.exitCode===null){const exited=new Promise(r=>child.once('exit',r));child.kill();await exited;}}
 async function call(route,method='GET',body){const response=await fetch('http://127.0.0.1:'+port+route,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:response.status,body:await response.json()};}
 async function create(){const result=await call('/api/books','POST',{storyId:'tanakh-ruth',title:'Library fixture',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'overlay'});assert.equal(result.status,201);return result.body;}
 await start();return {directory,start,stop,call,create,get calls(){return (log.match(/MOCK_PROVIDER/g)||[]).length;}};
}
const ok=result=>{assert.equal(result.status,200,JSON.stringify(result.body));return result.body;};
async function until(fn){for(let i=0;i<100;i++){const value=await fn();if(value)return value;await new Promise(r=>setTimeout(r,20));}throw new Error('Condition did not settle');}

test('CRUD preserves manuscript, cover artwork, sidecars and saved revisions through Trash and restoration',{timeout:20000},async()=>{
 const f=await fixture();try{
  assert.equal(ok(await f.call('/api/health')).bookManagement,true);
  let book=await f.create();const route='/api/books/'+book.id;
  const scenes=structuredClone(book.scenes);scenes[0].text='Ruth carried the gathered grain home to Naomi.';scenes[0].design.layers.find(l=>l.id==='story').text=scenes[0].text;
  book=ok(await f.call(route,'PATCH',{revision:book.revision,title:book.title,scenes,author:'Fixture author'}));
  book=ok(await f.call(route,'PATCH',{revision:book.revision,title:book.title,scenes:book.scenes,checks:{editorial:true,tradition:true,rights:true,metadata:true}}));
  assert.equal(book.checks.editorial,true);
  const oldRevision=book.revision;
  book=ok(await f.call(route+'/rename','POST',{revision:book.revision,title:'  A "Kind" <Harvest>  '}));
  assert.equal(book.title,'A "Kind" <Harvest>');assert.equal(book.checks.editorial,false);
  assert.equal((await f.call(route+'/rename','POST',{revision:oldRevision,title:'Stale overwrite'})).status,409);
  assert.equal(ok(await f.call(route+'/rename','POST',{revision:book.revision,title:book.title})).revision,book.revision);
  for(const title of ['',null,12,'a','x'.repeat(101)])assert.equal((await f.call(route+'/rename','POST',{revision:book.revision,title})).status,400);
  book=ok(await f.call(route+'/characters','POST',{revision:book.revision}));
  book=ok(await f.call(route+'/illustrate','POST',{revision:book.revision,scene:1,quality:'draft'}));
  const saved=structuredClone(book),asset=await readFile(path.join(f.directory,'assets',book.scenes[0].image.file));
  for(const kind of ['issues','rights','proofs','takes']){await mkdir(path.join(f.directory,kind),{recursive:true});await writeFile(path.join(f.directory,kind,book.id+'.json'),'[ ]\n');}
  const deleted=ok(await f.call(route,'DELETE',{revision:book.revision}));assert.equal(deleted.revision,book.revision+1);assert.ok(deleted.deletedAt);
  assert.equal(ok(await f.call('/api/books')).length,0);assert.equal(ok(await f.call('/api/books?status=trash'))[0].id,book.id);
  for(const [suffix,method,input] of [['','GET'],['','PATCH',{revision:deleted.revision}],['/illustrate','POST',{revision:deleted.revision,scene:1,quality:'draft'}],['/suggest','POST',{target:'sceneText',scene:1}],['/export','POST',{}],['/restore-version','POST',{revision:deleted.revision,sourceRevision:1}]])assert.equal((await f.call(route+suffix,method,input)).status,410,suffix);
  assert.equal((await f.call('/api/jobs','POST',{bookId:book.id,requestLimit:14})).status,410);
  assert.equal((await f.call(route+'/restore','POST',{revision:saved.revision})).status,409);
  book=ok(await f.call(route+'/restore','POST',{revision:deleted.revision}));assert.equal(book.deletedAt,undefined);assert.equal(book.revision,deleted.revision+1);
  for(const key of ['scenes','characterSheet','metadata','format','checks'])assert.deepEqual(book[key],saved[key],key);
  assert.deepEqual(await readFile(path.join(f.directory,'assets',book.scenes[0].image.file)),asset);
  for(const kind of ['issues','rights','proofs','takes'])assert.equal(await readFile(path.join(f.directory,kind,book.id+'.json'),'utf8'),'[ ]\n');
  assert.equal(ok(await f.call(route+'/versions/'+saved.revision)).title,saved.title);
  assert.equal((await f.call(route+'/restore','POST',{revision:book.revision})).status,409);
  // Restoring a historical content snapshot from Trash must never re-trash the book.
  book=ok(await f.call(route+'/restore-version','POST',{revision:book.revision,sourceRevision:deleted.revision}));assert.equal(book.deletedAt,undefined);assert.equal(ok(await f.call('/api/books')).length,1);
  assert.equal((await f.call('/api/books?status=everything')).status,400);assert.equal(f.calls,2);
 }finally{await f.stop();}
});

test('concurrent rename/delete share a revision and active image work blocks deletion',{timeout:20000},async()=>{
 const f=await fixture();try{
  let book=await f.create(),route='/api/books/'+book.id;
  const generating=f.call(route+'/characters','POST',{revision:book.revision});
  await until(async()=>ok(await f.call('/api/health')).activeOperations.images>0);
  assert.equal((await f.call(route,'DELETE',{revision:book.revision})).status,409);
  book=ok(await generating);assert.equal(book.deletedAt,undefined);
  const responses=await Promise.all([f.call(route+'/rename','POST',{revision:book.revision,title:'Concurrent renamed title'}),f.call(route,'DELETE',{revision:book.revision})]);
  assert.equal(responses.filter(r=>r.status===200).length,1);assert.ok(responses.some(r=>[409,410].includes(r.status)));
  const disk=JSON.parse(await readFile(path.join(f.directory,'library',book.id+'.json'),'utf8'));assert.equal(disk.revision,book.revision+1);assert.equal(f.calls,1);
 }finally{await f.stop();}
});

test('Trash survives restart, hides paused production, blocks retries and restores without resuming',{timeout:20000},async()=>{
 const f=await fixture();try{
  let book=await f.create();const route='/api/books/'+book.id;
  // A complete synthetic manuscript reaches a guided checkpoint without any provider request.
  const filename=path.join(f.directory,'library',book.id+'.json');book.mode='ai';await writeFile(filename,JSON.stringify(book));
  const input={bookId:book.id,requestLimit:14,workflow:'guided',clientRequestId:randomUUID()},created=await f.call('/api/jobs','POST',input);assert.equal(created.status,202);const jobId=created.body.id;
  const paused=await until(async()=>{const job=ok(await f.call('/api/jobs/'+jobId));return job.status==='paused'?job:null;});assert.equal(paused.requestsUsed,0);
  book=ok(await f.call(route,'DELETE',{revision:book.revision}));const revision=book.revision;
  assert.equal(ok(await f.call('/api/jobs')).length,0);assert.equal(ok(await f.call('/api/jobs/'+jobId)).bookTrashed,true);
  assert.equal((await f.call('/api/jobs/'+jobId+'/resume','POST',{requestLimit:15})).status,410);assert.equal((await f.call('/api/jobs','POST',input)).status,410);
  await f.stop();await f.start();assert.equal(ok(await f.call('/api/books')).length,0);assert.equal(ok(await f.call('/api/books?status=trash'))[0].revision,revision);assert.equal(ok(await f.call('/api/jobs')).length,0);
  book=ok(await f.call(route+'/restore','POST',{revision}));const returned=ok(await f.call('/api/jobs'))[0];assert.equal(returned.id,jobId);assert.equal(returned.status,'paused');assert.equal(returned.requestsUsed,0);assert.equal(returned.requestLimit,14);assert.equal(f.calls,0);
  // Resume with the old checkpoint approval is stale after the book's revision changes.
  assert.equal((await f.call('/api/jobs/'+jobId+'/resume','POST',{approval:paused.checkpoint})).status,409);
  assert.equal(ok(await f.call(route)).deletedAt,undefined);
 }finally{await f.stop();}
});
