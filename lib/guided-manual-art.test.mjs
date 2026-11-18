import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {makeBook,options} from './core.mjs';

const app=fileURLToPath(new URL('../',import.meta.url));
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4fycFAAUdAkDkZFr5AAAAAElFTkSuQmCC';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

test('guided checkpoints block manual page-image calls before the provider while text, layout and review remain usable',{timeout:15000},async t=>{
 const data=await mkdtemp(path.join(app,'../../work/guided-manual-art-')),envFile=path.join(data,'offline.env');
 await mkdir(path.join(data,'library'));await mkdir(path.join(data,'assets'));await writeFile(envFile,'OPENAI_API_KEY=offline-fixture-only\n');
 const seeded=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',layout:'overlay',mode:'ai'})),reference=seeded.id+'-characters-seeded.png',sceneFile=seeded.id+'-1-seeded.png';
 seeded.characterSheet={file:reference,url:'/assets/'+reference,width:1,height:1};seeded.scenes[0].image={file:sceneFile,url:'/assets/'+sceneFile,width:1,height:1,reference};
 await writeFile(path.join(data,'library',seeded.id+'.json'),JSON.stringify(seeded));await writeFile(path.join(data,'assets',reference),Buffer.from(png,'base64'));await writeFile(path.join(data,'assets',sceneFile),Buffer.from(png,'base64'));
 const socket=createServer();await new Promise(resolve=>socket.listen(0,'127.0.0.1',resolve));const port=socket.address().port;await new Promise(resolve=>socket.close(resolve));
 const bootstrap=`globalThis.fetch=async(url,init)=>{if(!String(url).startsWith('https://api.openai.com/v1/'))throw new Error('External network blocked');console.log('OFFLINE_PROVIDER_CALL');const body=JSON.parse(init.body);if(String(url).endsWith('/responses')){const value=body.text?.format?.name==='continuity_review'?JSON.stringify({summary:'Offline fixture comparison.',issues:[]}):'Ruth carried the grain carefully.';return new Response(JSON.stringify({status:'completed',model:'offline',output:[{content:[{type:'output_text',text:value}]}]}));}return new Response(JSON.stringify({data:[{b64_json:${JSON.stringify(png)}}]}));};await import(${JSON.stringify(new URL('../server.mjs',import.meta.url).href)});`;
 const child=spawn(process.execPath,['--input-type=module','-e',bootstrap],{cwd:app,env:{...process.env,PORT:String(port),SHUMI_DATA_DIR:data,SHUMI_ENV_FILE:envFile,OPENAI_API_KEY:''},windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',value=>output+=value);child.stderr.on('data',value=>output+=value);
 t.after(async()=>{if(child.exitCode===null){const exited=new Promise(resolve=>child.once('exit',resolve));child.kill();await exited;}});
 for(let i=0;!output.includes('Shumi Book Studio');i++){if(child.exitCode!==null||i>300)throw new Error(output||'Isolated server did not start');await pause(10);}
 const api=async(route,method='GET',body)=>{const response=await fetch('http://127.0.0.1:'+port+route,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});return {status:response.status,data:await response.json()};},base='/api/books/'+seeded.id,calls=()=>output.split('OFFLINE_PROVIDER_CALL').length-1;
 const created=await api('/api/jobs','POST',{bookId:seeded.id,workflow:'guided',scope:'foundation',requestLimit:2});assert.equal(created.status,202);const jobRoute='/api/jobs/'+created.data.id;
 let job;for(let i=0;i<300;i++){job=(await api(jobRoute)).data;if(job.checkpoint?.kind==='manuscript'&&(await api('/api/health')).data.activeOperations.books===0)break;if(i===299)throw new Error('Did not reach manuscript checkpoint');await pause(10);}
 assert.equal(calls(),0);assert.equal(job.requestsUsed,0);let book=(await api(base)).data;
 async function blockedAt(kind){
  const before=calls(),revision=book.revision;
  for(const [route,input] of [['illustrate',{scene:1,quality:'draft'}],['edit-image',{scene:1,quality:'draft',instruction:'Warm the light.'}],['takes',{kind:'image',scene:1,instruction:'Try a wider view.'}]]){const blocked=await api(base+'/'+route,'POST',{...input,revision});assert.equal(blocked.status,409,JSON.stringify(blocked));assert.match(blocked.data.error,kind==='manuscript'?/approve the story/i:/approve the character reference/i);assert.match(blocked.data.error,/Production desk/);}
  assert.equal(calls(),before,'checkpoint rejections must not contact the provider');assert.equal((await api(base)).data.revision,revision);assert.equal((await api('/api/health')).data.activeOperations.books,0,'rejections release book locks');
 }
 await blockedAt('manuscript');
 // Read and change layout/manuscript at a checkpoint. The next direct art call must
 // read current job state even though no explicit job refresh was requested.
 book.scenes[0].text='Ruth gathered grain beside the field.';book.scenes[0].design.layers[0].text=book.scenes[0].text;book.scenes[0].design.layers[0].x+=2;
 const saved=await api(base,'PATCH',{revision:book.revision,title:book.title,layout:book.layout,scenes:book.scenes,characterGuide:book.characterGuide});assert.equal(saved.status,200);book=saved.data;await blockedAt('manuscript');
 const alternative=await api(base+'/takes','POST',{revision:book.revision,kind:'text',scene:1,instruction:'Try a quieter opening.'});assert.equal(alternative.status,201);assert.equal(calls(),1);assert.equal((await api(base)).data.revision,book.revision);
 const review=await api(base+'/check-continuity','POST',{revision:book.revision,scene:1});assert.equal(review.status,200);assert.equal(calls(),2);assert.equal((await api(base)).data.revision,book.revision);
 const characterEdit=await api(base+'/edit-characters','POST',{revision:book.revision,instruction:'Keep the clothing colors consistent.',quality:'draft'});assert.equal(characterEdit.status,200);book=characterEdit.data;assert.equal(calls(),3);
 job=(await api(jobRoute)).data;const manuscriptApproved=await api(jobRoute+'/resume','POST',{approval:job.checkpoint});assert.equal(manuscriptApproved.status,200);job=manuscriptApproved.data;assert.equal(job.checkpoint.kind,'characters');assert.equal(job.requestsUsed,0);assert.equal(calls(),3);await blockedAt('characters');
 const completed=await api(jobRoute+'/resume','POST',{approval:job.checkpoint});assert.equal(completed.status,200);assert.equal(completed.data.status,'complete');assert.equal(calls(),3);
 // A finished guided foundation no longer blocks deliberate manual artwork work.
 const illustration=await api(base+'/illustrate','POST',{revision:book.revision,scene:1,quality:'draft'});assert.equal(illustration.status,200,JSON.stringify(illustration));book=illustration.data;
 const imageEdit=await api(base+'/edit-image','POST',{revision:book.revision,scene:1,instruction:'Warm the sky gently.',quality:'draft'});assert.equal(imageEdit.status,200);book=imageEdit.data;
 const imageTake=await api(base+'/takes','POST',{revision:book.revision,scene:1,kind:'image',instruction:'Try a closer view.'});assert.equal(imageTake.status,201);assert.equal(calls(),6);assert.equal((await api(base)).data.revision,book.revision);
});
