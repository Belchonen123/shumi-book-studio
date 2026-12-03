import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {mkdtemp,writeFile,readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import path from 'node:path';

const app=fileURLToPath(new URL('../',import.meta.url)),work=path.resolve(app,'../../work');
const options={storyId:'tanakh-ruth',title:'Batch fixture Ruth',age:'3-5',style:'Soft watercolor',layout:'overlay',sceneCount:12};
const item=(extra={})=>({options:{...options},requestLimit:2,quality:'draft',workflow:'automatic',writingMode:'standard',scope:'foundation',priority:0,...extra});
const plan=items=>({name:'HTTP batch fixture',items,authorizedRequests:items.reduce((sum,item)=>sum+item.requestLimit,0)});
async function freePort(){const server=createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;}
async function until(fn){for(let i=0;i<200;i++){const result=await fn();if(result)return result;await new Promise(resolve=>setTimeout(resolve,30));}throw new Error('Timed out waiting for the isolated batch state.');}

test('real local batch HTTP flow requires Run, advances around checkpoints, respects manual work and recovers paused without retrying uncertain requests',{timeout:45000},async()=>{
 const directory=await mkdtemp(path.join(work,'batch-http-')),envFile=path.join(directory,'offline.env'),controlFile=path.join(directory,'fixture-control.json'),callsFile=path.join(directory,'fixture-calls.jsonl'),port=await freePort();
 await writeFile(envFile,'OPENAI_API_KEY=offline-batch-fixture-only\n');await writeFile(controlFile,JSON.stringify({hold:false}));await writeFile(callsFile,'');
 const stories=['Naomi prepared to leave the place she had known.','Ruth chose to stay beside Naomi on the long journey.','They reached Bethlehem as the barley harvest began.','Ruth asked to gather grain behind the harvesters.','She worked carefully among the golden stalks.','Boaz noticed Ruth and made room for her.','Water waited nearby when Ruth needed a drink.','At mealtime Boaz offered Ruth food to eat.','Ruth kept some food to share with Naomi.','She gathered the grain and carried it home.','Naomi listened as Ruth described the day.','Their daily acts of care brought a new hope.'];
 const manuscript={scenes:stories.map((text,index)=>({text,art:'An original harvest scene with Ruth and Naomi, moment '+(index+1),source:'Ruth 1-4'})),parentNote:'Read together and talk gently about grief and care.',characterGuide:'Ruth and Naomi are adults in modest ancient clothing.',description:'An original retelling of Ruth for young readers.',discussion:['What did Ruth choose?','Who offered care?','What changed today?'],keywords:['Ruth story','kindness book','Bible retelling','read together','harvest story','family care','young readers'],storyCraft:null};
 const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4fycFAAUdAkDkZFr5AAAAAElFTkSuQmCC';
 const boot=`import {appendFile,readFile} from 'node:fs/promises';globalThis.fetch=async(url,init)=>{if(!['https://api.openai.com/v1/responses','https://api.openai.com/v1/images/edits','https://api.openai.com/v1/images/generations'].includes(url))throw new Error('External network blocked by batch HTTP fixture');const body=JSON.parse(init.body),name=body.text?.format?.name;if(name&&name!=='childrens_book')throw new Error('Unexpected text schema');await appendFile(${JSON.stringify(callsFile)},JSON.stringify({name:name||'image',at:Date.now()})+'\\n');while(JSON.parse(await readFile(${JSON.stringify(controlFile)},'utf8')).hold)await new Promise(resolve=>setTimeout(resolve,20));return new Response(JSON.stringify(name?{status:'completed',model:'offline-batch-fixture',usage:{input_tokens:3,output_tokens:4},output:[{content:[{type:'output_text',text:JSON.stringify(${JSON.stringify(manuscript)})}]}]}:{data:[{b64_json:${JSON.stringify(png)}}]}),{status:200});};await import(${JSON.stringify(new URL('../server.mjs',import.meta.url).href)});`;
 let child=null,stdout='',stderr='';
 async function start(){stdout='';stderr='';child=spawn(process.execPath,['--input-type=module','-e',boot],{cwd:app,env:{...process.env,PORT:String(port),SHUMI_DATA_DIR:directory,SHUMI_ENV_FILE:envFile,OPENAI_API_KEY:'',SHUMI_TEST_MODE:'1'},windowsHide:true,stdio:['ignore','pipe','pipe']});child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>stderr+=data);await until(()=>{if(child.exitCode!==null)throw new Error('Isolated server exited: '+stderr);return stdout.includes('Shumi Book Studio');});}
 async function stop(){if(child&&child.exitCode===null){const ended=new Promise(resolve=>child.once('exit',resolve));child.kill();await ended;}child=null;}
 const raw=async(route,method='GET',body)=>{const response=await fetch('http://127.0.0.1:'+port+route,{method,headers:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});return {status:response.status,data:await response.json()};};
 const api=async(...args)=>{const result=await raw(...args);assert.ok(result.status>=200&&result.status<300,args[0]+' '+JSON.stringify(result));return result.data;};
 const count=async()=>(await readFile(callsFile,'utf8')).trim().split(/\n/).filter(Boolean).length;
 try{
  await start();assert.equal((await api('/api/health')).productionBatches,true);
  assert.equal((await raw('/api/batches','POST',{...plan([item()]),authorizedRequests:1})).status,400);
  assert.equal((await raw('/api/batches','POST',plan([item({requestLimit:51})]))).status,400);
  let batch=await api('/api/batches','POST',plan([item({workflow:'guided',options:{...options,title:'Guided first book'}}),item({options:{...options,title:'Automatic second book'}})]));
  assert.equal(await count(),0);assert.equal((await api('/api/jobs')).length,0);
  assert.equal((await raw('/api/batches/'+batch.id+'/run','POST',{revision:999})).status,409);
  batch=await api('/api/batches/'+batch.id+'/run','POST',{revision:batch.revision});
  batch=await until(async()=>{const value=await api('/api/batches/'+batch.id);return value.counts.waiting_review===1&&value.counts.complete===1&&value;});
  assert.equal(await count(),3);assert.equal(batch.requestsUsed,3);const checkpoint=batch.items.find(row=>row.phase==='waiting_review'),finished=batch.items.find(row=>row.phase==='complete');
  const guidedBook=await api('/api/books/'+checkpoint.job.bookId);assert.equal(guidedBook.characterSheet,null);assert.equal(checkpoint.job.checkpoint.kind,'manuscript');
  let book=await api('/api/books/'+finished.job.bookId),scenes=structuredClone(book.scenes);scenes[0].design.image.locked=true;
  book=await api('/api/books/'+book.id,'PATCH',{revision:book.revision,title:book.title,scenes});
  let lockedBatch=await api('/api/batches','POST',plan([item({options:undefined,bookId:book.id,scope:'book',requestLimit:12})]));lockedBatch=await api('/api/batches/'+lockedBatch.id+'/run','POST',{revision:lockedBatch.revision});
  lockedBatch=await until(async()=>{const value=await api('/api/batches/'+lockedBatch.id);return value.counts.attention===1&&value;});assert.equal(await count(),3);assert.match(lockedBatch.items[0].job.message,/Unlock scene 1/);assert.equal(lockedBatch.items[0].job.requestsUsed,0);assert.equal((await api('/api/books/'+book.id)).scenes[0].design.image.locked,true);
  // The manual job holds the single shared slot. Saving/running another batch cannot bypass it.
  await writeFile(controlFile,JSON.stringify({hold:true}));const clientRequestId=randomUUID(),manual=await api('/api/jobs','POST',{...item(),clientRequestId});await until(async()=>await count()===4);
  const duplicate=await api('/api/jobs','POST',{...item(),clientRequestId:clientRequestId.toUpperCase()});assert.equal(duplicate.id,manual.id);
  assert.equal((await raw('/api/jobs','POST',{...item(),clientRequestId:randomUUID()})).status,409);
  let waiting=await api('/api/batches','POST',plan([item()]));waiting=await api('/api/batches/'+waiting.id+'/run','POST',{revision:waiting.revision});assert.equal(waiting.counts.planned,1);assert.equal(waiting.items[0].jobId,null);assert.equal(await count(),4);
  waiting=await api('/api/batches/'+waiting.id+'/pause','POST',{revision:waiting.revision});assert.equal((await api('/api/jobs/'+manual.id)).active,true);
  await api('/api/jobs/'+manual.id+'/pause','POST',{});await writeFile(controlFile,JSON.stringify({hold:false}));await until(async()=>{const job=await api('/api/jobs/'+manual.id);return job.status==='paused'&&!job.active;});assert.equal(await count(),4);
  // Stop during an accepted request: neither a server restart nor Run batch may retry that uncertain step.
  await writeFile(controlFile,JSON.stringify({hold:true}));let interrupted=await api('/api/batches','POST',plan([item(),item()]));interrupted=await api('/api/batches/'+interrupted.id+'/run','POST',{revision:interrupted.revision});await until(async()=>await count()===5);interrupted=await api('/api/batches/'+interrupted.id);const interruptedJob=interrupted.items.find(row=>row.jobId).jobId;
  await stop();await writeFile(controlFile,JSON.stringify({hold:false}));await start();
  interrupted=await api('/api/batches/'+interrupted.id);assert.equal(interrupted.status,'paused');assert.equal(interrupted.items.find(row=>row.jobId===interruptedJob).phase,'attention');assert.equal(await count(),5);
  await new Promise(resolve=>setTimeout(resolve,650));assert.equal(await count(),5);assert.equal((await api('/api/batches/'+waiting.id)).status,'paused');
  interrupted=await api('/api/batches/'+interrupted.id+'/run','POST',{revision:interrupted.revision});interrupted=await until(async()=>{const value=await api('/api/batches/'+interrupted.id);return value.counts.complete===1&&value.counts.attention===1&&value;});
  assert.equal(await count(),7);assert.equal((await api('/api/jobs/'+interruptedJob)).requestsUsed,1);assert.equal(interrupted.requestsUsed,3);
  assert.equal((await raw('/api/batches/'+interrupted.id,'PATCH',{...plan(interrupted.items.map(row=>({...row.request,id:row.id,priority:row.priority}))),revision:interrupted.revision-1})).status,409);
  // Explicitly approving an individual guided job is separate from batch control.
  const latest=await api('/api/jobs/'+checkpoint.jobId);await api('/api/jobs/'+latest.id+'/resume','POST',{requestLimit:3,approval:latest.checkpoint});await until(async()=>{const job=await api('/api/jobs/'+latest.id);return job.checkpoint?.kind==='characters'&&job;});
  batch=await api('/api/batches/'+batch.id);assert.equal(batch.authorizationChanged,true);assert.equal((await raw('/api/batches/'+batch.id+'/run','POST',{revision:batch.revision})).status,409);assert.equal(await count(),8);
 }finally{await stop();}
});
