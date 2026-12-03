import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {randomUUID} from 'node:crypto';
import {createEditorialDraft} from './editorial.mjs';
const app=fileURLToPath(new URL('../',import.meta.url)),work=path.resolve(app,'../../work');
const generatedPNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC';
const uploadedPNG='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4fycFAAUdAkDkZFr5AAAAAElFTkSuQmCC';
const settings={storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',layout:'overlay',mode:'ai'};
const manuscript={scenes:Array.from({length:12},(_,i)=>({text:`Fixture scene ${i+1}: Ruth notices the grain and takes a careful step.`,art:`Scene ${i+1}: show Ruth walking in a field with Naomi nearby.`,source:'Ruth 1–4'})),parentNote:'Fixture adult note about an original retelling.',discussion:['What did Ruth notice?','Who helped?','What changed?'],characterGuide:'Ruth wears an ochre shawl; Naomi wears a blue shawl.',description:'Fixture original book description.',keywords:['Ruth for children','Bible kindness','family reading','gentle stories','grain harvest','picture book','read together'],storyCraft:{storyPromise:'Follow Ruth through the harvest.',emotionalArc:'Uncertainty turns into belonging.',readAloudNotes:'Use a quiet and warm voice.',scenePurposes:Array.from({length:12},(_,i)=>`Scene ${i+1} moves the journey forward.`)}};
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function freePort(){const s=createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));return port;}
async function fixture(t,{holdScenes=[]}={}){
 await mkdir(work,{recursive:true});const data=await mkdtemp(path.join(work,'guided-http-')),env=path.join(data,'offline.env'),callsPath=path.join(data,'provider-calls.jsonl');await writeFile(env,'OPENAI_API_KEY=offline-guided-fixture-only\n');await writeFile(callsPath,'');
 const bootstrap=`import {appendFile,access} from 'node:fs/promises';let sceneRequest=0;globalThis.fetch=async(url,init)=>{if(!String(url).startsWith('https://api.openai.com/v1/'))throw new Error('Unexpected external request');const endpoint=String(url).split('/v1/')[1],body=JSON.parse(init.body);await appendFile(${JSON.stringify(callsPath)},JSON.stringify({endpoint,body})+'\\n');await new Promise(r=>setTimeout(r,15));if(endpoint==='responses')return new Response(JSON.stringify({status:'completed',model:'offline-text',usage:{},output:[{content:[{type:'output_text',text:JSON.stringify(${JSON.stringify(manuscript)})}]}]}));if(!['images/generations','images/edits'].includes(endpoint))throw new Error('Unexpected provider endpoint');if(endpoint==='images/edits'&&${JSON.stringify(holdScenes)}.includes(++sceneRequest)){while(true){try{await access(${JSON.stringify(data)}+'/release-'+sceneRequest);break;}catch{await new Promise(r=>setTimeout(r,10));}}}return new Response(JSON.stringify({data:[{b64_json:${JSON.stringify(generatedPNG)}}],usage:{}}));};await import(${JSON.stringify(new URL('../server.mjs',import.meta.url).href)});`;
 let child,origin,output='';
 async function stop(){if(child&&child.exitCode===null){const exited=new Promise(r=>child.once('exit',r));child.kill();await exited;}}
 async function start(){const port=await freePort();origin='http://127.0.0.1:'+port;output='';child=spawn(process.execPath,['--input-type=module','-e',bootstrap],{cwd:app,env:{...process.env,PORT:String(port),SHUMI_DATA_DIR:data,SHUMI_ENV_FILE:env,OPENAI_API_KEY:''},windowsHide:true,stdio:['ignore','pipe','pipe']});child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);for(let i=0;!output.includes('Shumi Book Studio');i++){if(child.exitCode!==null||i>250)throw new Error(output||'Isolated server did not start');await delay(10);}}
 t.after(stop);await start();
 const api=async(route,method='GET',body)=>{const res=await fetch(origin+route,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});return {status:res.status,data:await res.json()};};
 const calls=async()=>{const source=await readFile(callsPath,'utf8');return source.trim()?source.trim().split('\n').filter(Boolean).map(JSON.parse):[];};
 async function waitJob(id,predicate){for(let i=0;i<500;i++){const result=await api('/api/jobs/'+id);assert.equal(result.status,200);if(predicate(result.data)){if(result.data.active||(await api('/api/health')).data.activeOperations.books===0)return result.data;}if(['failed','blocked','interrupted'].includes(result.data.status))throw new Error(JSON.stringify(result.data));await delay(10);}throw new Error('Guided fixture job did not reach expected state. '+output);}
 return {data,api,calls,waitJob,releaseScene:n=>writeFile(path.join(data,'release-'+n),''),restart:async()=>{await stop();await start();}};
}
function patch(book,extra={}){return {revision:book.revision,title:book.title,scenes:book.scenes,author:book.metadata.author,imprint:book.metadata.imprint,characterGuide:book.characterGuide,...extra};}
const approve=job=>({approval:structuredClone(job.checkpoint)});

test('guided HTTP production stops before images, accepts saved edits, rejects stale approvals and uses the approved uploaded reference',{timeout:20000},async t=>{
 const f=await fixture(t),created=await f.api('/api/jobs','POST',{clientRequestId:randomUUID(),options:settings,workflow:'guided',scope:'book',quality:'draft',requestLimit:14});assert.equal(created.status,202,JSON.stringify(created));const id=created.data.id,route='/api/books/'+created.data.bookId;
 let job=await f.waitJob(id,j=>j.status==='paused'&&j.checkpoint?.kind==='manuscript');assert.equal(job.stage,'review_manuscript');assert.equal(job.requestsUsed,1);assert.equal(job.active,false);assert.equal(job.checkpoint.referenceFile,null);assert.deepEqual((await f.calls()).map(c=>c.endpoint),['responses']);const originalApproval=approve(job);
 const plain=await f.api('/api/jobs/'+id+'/resume','POST',{});assert.equal(plain.status,200);assert.equal(plain.data.checkpoint.kind,'manuscript');assert.equal((await f.calls()).length,1);
 await f.restart();job=await f.waitJob(id,j=>j.status==='paused'&&j.checkpoint?.kind==='manuscript');assert.equal(job.requestsUsed,1);assert.equal((await f.calls()).length,1,'restarting a checkpoint must not send a provider request');
 let book=(await f.api(route)).data;assert.equal(book.characterSheet,null);assert.ok(book.scenes.every(s=>!s.image));book.scenes[0].text='EDITED_MANUSCRIPT_SENTINEL: Ruth carries the grain carefully.';book.scenes[0].design.layers[0].text=book.scenes[0].text;book.scenes[0].art='EDITED_ART_SENTINEL: Ruth carries grain at dawn.';book.characterGuide='EDITED_CHARACTER_SENTINEL: Ruth wears a green sash; Naomi wears blue.';book.editorial=createEditorialDraft(book);book.editorial.sourcePacket.houseStyle='GUIDED_STYLE_SENTINEL: restrained ochre and green palette.';book.editorial.sourcePacket.traditionGuardrails='GUIDED_GUARDRAIL_SENTINEL: preserve source chronology.';
 const changed=await f.api(route,'PATCH',patch(book,{editorial:book.editorial}));assert.equal(changed.status,200,JSON.stringify(changed));book=changed.data;assert.equal(book.revision,2);
 assert.equal((await f.api('/api/jobs/'+id+'/resume','POST',originalApproval)).status,409);assert.equal((await f.calls()).length,1);
 job=(await f.api('/api/jobs/'+id)).data;assert.equal(job.checkpoint.revision,book.revision);const continueManuscript=await f.api('/api/jobs/'+id+'/resume','POST',approve(job));assert.equal(continueManuscript.status,200,JSON.stringify(continueManuscript));
 job=await f.waitJob(id,j=>j.status==='paused'&&j.checkpoint?.kind==='characters');assert.equal(job.stage,'review_characters');assert.equal(job.requestsUsed,2);let calls=await f.calls();assert.deepEqual(calls.map(c=>c.endpoint),['responses','images/generations']);assert.match(calls[1].body.prompt,/EDITED_CHARACTER_SENTINEL/);for(const marker of ['EDITED_MANUSCRIPT_SENTINEL','GUIDED_STYLE_SENTINEL','GUIDED_GUARDRAIL_SENTINEL'])assert.ok(calls[1].body.prompt.includes(marker),'Reference request must include saved checkpoint context: '+marker);const generatedReferenceApproval=approve(job);book=(await f.api(route)).data;assert.ok(book.scenes.every(s=>!s.image));const oldReference=book.characterSheet.file;
 const continuedWithoutApproval=await f.api('/api/jobs/'+id+'/resume','POST',{});assert.equal(continuedWithoutApproval.status,200);assert.equal(continuedWithoutApproval.data.checkpoint.kind,'characters');assert.equal((await f.calls()).length,2);
 const uploaded=await f.api(route+'/upload-reference','POST',{revision:book.revision,png:uploadedPNG,originalName:'approved-reference.png',originalType:'image/png',sourceWidth:1,sourceHeight:1});assert.equal(uploaded.status,200,JSON.stringify(uploaded));book=uploaded.data;assert.notEqual(book.characterSheet.file,oldReference);assert.ok(book.characterHistory.some(a=>a.file===oldReference));
 assert.equal((await f.api('/api/jobs/'+id+'/resume','POST',generatedReferenceApproval)).status,409);assert.equal((await f.calls()).length,2);
 job=(await f.api('/api/jobs/'+id)).data;assert.equal(job.checkpoint.revision,book.revision);assert.equal(job.checkpoint.referenceFile,book.characterSheet.file);assert.equal((await f.api('/api/jobs/'+id+'/resume','POST',{approval:{...job.checkpoint,referenceFile:oldReference}})).status,409);assert.equal((await f.calls()).length,2);
 const referenceApproved=await f.api('/api/jobs/'+id+'/resume','POST',approve(job));assert.equal(referenceApproved.status,200,JSON.stringify(referenceApproved));job=await f.waitJob(id,j=>j.status==='complete');book=(await f.api(route)).data;calls=await f.calls();assert.equal(job.requestsUsed,14);assert.equal(job.completedImages,12);assert.equal(calls.length,14);assert.ok(calls.slice(2).every(c=>c.endpoint==='images/edits'));assert.ok(book.scenes.every(s=>s.image?.reference===book.characterSheet.file));
 for(const c of calls.slice(2))assert.equal(c.body.images[0].image_url,'data:image/png;base64,'+uploadedPNG);
 assert.match(calls[2].body.prompt,/EDITED_MANUSCRIPT_SENTINEL/);assert.match(calls[2].body.prompt,/EDITED_ART_SENTINEL/);assert.match(calls[2].body.prompt,/GUIDED_STYLE_SENTINEL/);assert.equal(book.scenes[0].text,'EDITED_MANUSCRIPT_SENTINEL: Ruth carries the grain carefully.');assert.equal(book.format.pages,24);assert.ok(Object.values(book.checks).every(v=>!v),'workflow approvals are not editorial/rights/print approvals');assert.match(job.message,/layout|review/i);
 const persisted=JSON.parse(await readFile(path.join(f.data,'jobs',id+'.json'),'utf8'));assert.equal(persisted.workflow,'guided');assert.equal(persisted.requestsUsed,14);
});

test('omitted automatic workflow remains a single uninterrupted 14-request book sequence',{timeout:15000},async t=>{
 const f=await fixture(t),created=await f.api('/api/jobs','POST',{options:{...settings,title:'Automatic compatibility fixture'},scope:'book',quality:'draft',requestLimit:14});assert.equal(created.status,202);const job=await f.waitJob(created.data.id,j=>j.status==='complete'),calls=await f.calls(),book=(await f.api('/api/books/'+job.bookId)).data;assert.equal(job.workflow,'automatic');assert.equal(job.requestsUsed,14);assert.deepEqual(calls.map(c=>c.endpoint),['responses','images/generations',...Array(12).fill('images/edits')]);assert.equal(book.scenes.filter(s=>s.image).length,12);assert.ok(!job.checkpoint);assert.ok(Object.values(book.checks).every(v=>!v));
});

test('guided foundation approves manuscript and reference without creating scene artwork',{timeout:15000},async t=>{
 const f=await fixture(t),requestId=randomUUID(),input={options:settings,workflow:'guided',scope:'foundation',quality:'draft',requestLimit:2,clientRequestId:requestId},created=await f.api('/api/jobs','POST',input);assert.equal(created.status,202);let job=await f.waitJob(created.data.id,j=>j.checkpoint?.kind==='manuscript');assert.equal((await f.api('/api/jobs','POST',input)).data.id,job.id);assert.equal((await f.api('/api/jobs','POST',{...input,workflow:'automatic'})).status,409,'a client request ID must not change workflow mode');await f.api('/api/jobs/'+job.id+'/resume','POST',approve(job));job=await f.waitJob(job.id,j=>j.checkpoint?.kind==='characters');assert.equal((await f.calls()).length,2);const response=await f.api('/api/jobs/'+job.id+'/resume','POST',approve(job));assert.equal(response.status,200);job=await f.waitJob(job.id,j=>j.status==='complete');assert.equal(job.requestsUsed,2);assert.deepEqual((await f.calls()).map(c=>c.endpoint),['responses','images/generations']);const book=(await f.api('/api/books/'+job.bookId)).data;assert.ok(book.characterSheet);assert.ok(book.scenes.every(s=>!s.image));
});


test('completed pages save during guided image requests; incoming artwork and edits merge without replay or lost work',{timeout:25000},async t=>{
 const f=await fixture(t,{holdScenes:[2,3]}),created=await f.api('/api/jobs','POST',{options:settings,workflow:'guided',scope:'book',quality:'draft',requestLimit:14}),id=created.data.id,route='/api/books/'+created.data.bookId;
 let job=await f.waitJob(id,j=>j.checkpoint?.kind==='manuscript');assert.equal((await f.api('/api/jobs/'+id+'/resume','POST',approve(job))).status,200);
 job=await f.waitJob(id,j=>j.checkpoint?.kind==='characters');assert.equal((await f.api('/api/jobs/'+id+'/resume','POST',approve(job))).status,200);
 job=await f.waitJob(id,j=>j.activeStep?.scene===2);
 const original=(await f.api(route)).data;assert.equal(original.productionEditing.canEdit,true);assert.equal(original.scenes.filter(s=>s.image).length,1);
 const edit=structuredClone(original);edit.scenes[0].text='Ruth lifted her basket. One small kindness could become another.';edit.scenes[0].design.layers[0].text=edit.scenes[0].text;edit.scenes[0].design.image.x+=12;
 const saved=await f.api(route,'PATCH',patch(edit));assert.equal(saved.status,200,JSON.stringify(saved));assert.equal(saved.data.scenes[0].text,edit.scenes[0].text);assert.equal((await f.api('/api/jobs/'+id)).data.active,true);
 const bad=structuredClone(saved.data);bad.scenes[1].text='This unfinished scene must stay protected.';
 assert.equal((await f.api(route,'PATCH',patch(bad))).status,409);
 assert.equal((await f.api(route,'PATCH',patch(saved.data,{characterGuide:'A different cast should be rejected.'}))).status,409);
 assert.equal((await f.api(route+'/characters','POST',{revision:saved.data.revision})).status,409);
 assert.equal((await f.api(route,'PATCH',patch(original))).status,409,'a second editor cannot overwrite saved prose');
 await f.releaseScene(2);job=await f.waitJob(id,j=>j.activeStep?.scene===3);
 const latest=(await f.api(route)).data;assert.equal(latest.scenes.filter(s=>s.image).length,2);assert.equal(latest.scenes[0].text,edit.scenes[0].text);assert.equal(latest.scenes[0].design.image.x,edit.scenes[0].design.image.x);
 const stale=structuredClone(saved.data);stale.scenes[0].text='Ruth lifted her basket and smiled. A small kindness could grow.';stale.scenes[0].design.layers[0].text=stale.scenes[0].text;
 const rebased=await f.api(route,'PATCH',patch(stale));assert.equal(rebased.status,200,JSON.stringify(rebased));assert.ok(rebased.data.scenes[1].image,'saving an older editor keeps the new image');
 await f.releaseScene(3);job=await f.waitJob(id,j=>j.status==='complete');const final=(await f.api(route)).data;
 assert.equal(final.scenes[0].text,stale.scenes[0].text);assert.equal(final.scenes[0].design.image.x,edit.scenes[0].design.image.x);assert.equal(final.scenes.filter(s=>s.image).length,12);assert.equal(job.requestsUsed,14);assert.equal((await f.calls()).length,14);assert.equal(final.productionEditing,null);assert.equal(job.pageEdits.length,2);assert.ok(Object.values(final.checks).every(v=>!v));
 const lastDraft=structuredClone(rebased.data);lastDraft.scenes[0].design.image.y+=8;
 const afterCompletion=await f.api(route,'PATCH',patch(lastDraft));assert.equal(afterCompletion.status,200,JSON.stringify(afterCompletion));assert.equal(afterCompletion.data.scenes.filter(s=>s.image).length,12,'artwork-only rebasing also works after the job finishes');
});
