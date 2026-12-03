import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
const app=fileURLToPath(new URL('../',import.meta.url));
test('local workspace backup routes preserve saved/trashed books, restore independently and persist schedules',{timeout:20000},async()=>{
 const data=await mkdtemp(path.resolve(app,'../../work/backup-http-')),env=path.join(data,'offline.env');await writeFile(env,'');
 const socket=createServer();await new Promise(r=>socket.listen(0,'127.0.0.1',r));const port=socket.address().port;await new Promise(r=>socket.close(r));
 let child;const start=async()=>{child=spawn(process.execPath,['--input-type=module','-e',`globalThis.fetch=()=>{throw new Error('No provider calls in backup tests');};await import(${JSON.stringify(new URL('../server.mjs',import.meta.url).href)});`],{cwd:app,env:{...process.env,PORT:String(port),SHUMI_DATA_DIR:data,SHUMI_ENV_FILE:env,OPENAI_API_KEY:'',SHUMI_TEST_MODE:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});await new Promise((resolve,reject)=>{let out='',errors='';const timer=setTimeout(()=>reject(new Error(errors||'Startup timed out')),6000);child.stdout.on('data',b=>{out+=b;if(out.includes('Shumi Book Studio')){clearTimeout(timer);resolve();}});child.stderr.on('data',b=>errors+=b);child.once('exit',code=>{clearTimeout(timer);reject(new Error('Startup exit '+code+': '+errors));});});};
 const stop=async()=>{if(child?.exitCode===null){const exited=new Promise(r=>child.once('exit',r));child.kill();await exited;}};
 const call=async(route,method='GET',body)=>{const r=await fetch('http://127.0.0.1:'+port+route,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:r.status,body:await r.json()};};
 try{
  await start();assert.equal((await call('/api/health')).body.workspaceBackups,true);
  let book=(await call('/api/books','POST',{storyId:'tanakh-ruth',mode:'outline',age:'3-5',style:'Soft watercolor',title:'Recovery fixture'})).body;
  book=(await call('/api/books/'+book.id,'DELETE',{revision:book.revision})).body;
  assert.equal((await call('/api/workspace/backups')).body.settings.enabled,false);
  let result=await call('/api/workspace/backups','POST',{});assert.equal(result.status,201,JSON.stringify(result.body));const backup=result.body;
  assert.equal(backup.books,1);assert.equal((await call('/api/workspace/backups/'+backup.id+'/verify','POST',{})).status,200);
  const before=await readFile(path.join(data,'library',book.id+'.json'),'utf8');
  result=await call('/api/workspace/backups/'+backup.id+'/restore-copy','POST',{});assert.equal(result.status,200);assert.equal(result.body.verified,true);assert.equal(await readFile(path.join(result.body.path,'library',book.id+'.json'),'utf8'),before);assert.equal(await readFile(path.join(data,'library',book.id+'.json'),'utf8'),before);
  assert.equal((await call('/api/workspace/backup-settings','PATCH',{enabled:true,intervalHours:1})).status,400);
  assert.equal((await call('/api/workspace/backup-settings','PATCH',{enabled:true,intervalHours:24})).status,200);
  await stop();await start();result=await call('/api/workspace/backups');assert.equal(result.body.settings.enabled,true);assert.equal(result.body.backups.length,1);assert.equal(result.body.settings.lastBackupAt,backup.createdAt);
  assert.equal((await call('/api/books')).body.length,0);assert.equal((await call('/api/books?status=trash')).body.length,1);
 }finally{await stop();}
});
