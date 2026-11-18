import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {unzipSync,strFromU8} from 'fflate';
import {defaultDesign} from './design.mjs';
import {defaultCoverDesign} from '../public/cover-model.js';
import {createEditorialDraft} from './editorial.mjs';
const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),work=path.resolve(app,'../../work');
async function freePort(){const server=createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;}

test('isolated HTTP page issues, editorial/cover saves, review ZIPs and historical restoration preserve exact revision boundaries',{timeout:120000},async()=>{
 await mkdir(work,{recursive:true});const data=await mkdtemp(path.join(work,'page-issues-http-')),env=path.join(data,'empty.env');await writeFile(env,'');const port=await freePort(),origin='http://127.0.0.1:'+port;
 let output='';const child=spawn(process.execPath,['server.mjs'],{cwd:app,env:{...process.env,PORT:String(port),SHUMI_DATA_DIR:data,SHUMI_ENV_FILE:env,OPENAI_API_KEY:''},windowsHide:true,stdio:['ignore','pipe','pipe']});child.stdout.on('data',value=>output+=value);child.stderr.on('data',value=>output+=value);
 const request=async(route,method='GET',input)=>{const response=await fetch(origin+route,{method,headers:input?{'Content-Type':'application/json'}:{},body:input?JSON.stringify(input):undefined});return {status:response.status,data:await response.json()};};
 try{
  for(let i=0;!output.includes('Shumi Book Studio');i++){if(child.exitCode!==null||i>200)throw new Error(output||'Fixture server did not start.');await new Promise(resolve=>setTimeout(resolve,20));}
  const created=await request('/api/books','POST',{storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'facing',title:'Isolated page review'});assert.equal(created.status,201);const b=created.data,route='/api/books/'+b.id;
  const issueInput={expectedRevision:1,pageId:'scene-1-text',reviewer:'Fixture Page Editor',category:'editorial',severity:'blocker',note:'Review the overlay before print.'};const initial=await request(route+'/issues','POST',issueInput);assert.equal(initial.status,201);const issue=initial.data.issues[0];assert.equal(issue.pageNumber,4);
  const cover=defaultCoverDesign();cover.colors.front='#446688';cover.image.scene=2;const editorial=createEditorialDraft(b);editorial.sourcePacket.references='Ruth 1–4; fixture source packet';
  const payload={revision:1,title:b.title,layout:'overlay',scenes:b.scenes.map(scene=>({...scene,design:defaultDesign(scene.text,'overlay')})),author:'Fixture Author',imprint:'Fixture Press',description:b.metadata.description,keywords:b.metadata.keywords,series:'A Changed Cover Series',characterGuide:b.characterGuide,checks:b.checks,coverDesign:cover,editorial};
  const saved=await request(route,'PATCH',payload);assert.equal(saved.status,200);assert.equal(saved.data.revision,2);assert.equal(saved.data.format.pages,24);assert.equal(saved.data.metadata.series,payload.series);assert.deepEqual(saved.data.coverDesign,cover);assert.deepEqual(saved.data.editorial,editorial);
  const stale=await request(route+'/proofs');assert.equal(stale.data.issues[0].current,false);assert.equal(stale.data.issues[0].status,'open');
  assert.equal((await request(route+'/issues/'+issue.id+'/actions','POST',{expectedRevision:1,expectedIssueVersion:1,status:'resolved',reviewer:'Fixture Editor',note:'Stale action.'})).status,409);
  const resolved=await request(route+'/issues/'+issue.id+'/actions','POST',{expectedRevision:2,expectedIssueVersion:1,status:'resolved',reviewer:'Fixture Editor',note:'Inspected the corrected overlay.'});assert.equal(resolved.status,200);assert.equal(resolved.data.issues[0].history.length,2);
  const reopened=await request(route+'/issues/'+issue.id+'/actions','POST',{expectedRevision:2,expectedIssueVersion:2,status:'open',pageId:'scene-1-art',reviewer:'Fixture Editor',note:'Reopened against the actual current page.'});assert.equal(reopened.status,200);assert.equal(reopened.data.issues[0].current,true);
  const proof=await request(route+'/proofs','POST',{expectedRevision:2,reviewer:'Fixture Rights Reviewer',category:'rights',decision:'approved',note:'Recorded fixture rights review.'});assert.equal(proof.status,201);
  const exported=await fetch(origin+route+'/export',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({print:false})});assert.equal(exported.status,200);const zip=new Uint8Array(await exported.arrayBuffer());await writeFile(path.join(data,'review-with-issues.zip'),zip);const files=unzipSync(zip),context=JSON.parse(strFromU8(files['review-records.json'])),manifest=JSON.parse(strFromU8(files['release-manifest.json']));
  assert.equal(context.records[0].reviewer,'Fixture Rights Reviewer');assert.equal(context.issues[0].history.length,3);assert.match(strFromU8(files['review-sheet.txt']),/Reopened against the actual current page/);assert.equal(JSON.parse(strFromU8(files['cover-plan.json'])).colors.front,'#446688');
  for(const name of ['review-records.json','review-sheet.txt','cover-plan.json']){assert.equal(manifest.files[name].bytes,files[name].length);assert.equal(manifest.files[name].sha256,createHash('sha256').update(files[name]).digest('hex'));}
  const print=await request(route+'/export','POST',{print:true});assert.equal(print.status,400);assert.match(print.data.error,/Unresolved blocker/);
  const importResponse=await fetch(origin+'/api/import/project',{method:'POST',headers:{'Content-Type':'application/zip'},body:zip}),imported=await importResponse.json();assert.equal(importResponse.status,201,JSON.stringify(imported));assert.notEqual(imported.book.id,b.id);assert.equal(imported.summary.historicalIssues,1);assert.equal(imported.summary.historicalReviews,1);
  const after=await request('/api/books/'+imported.book.id+'/proofs');assert.deepEqual(after.data.currentApproved,[]);assert.deepEqual(after.data.issues,[]);assert.equal(after.data.importedContexts[0].trusted,false);assert.equal(after.data.importedContexts[0].issues[0].status,'open');assert.equal((await request(route)).data.revision,2);
  for(const module of ['/lib/editorial.mjs','/story-review.js','/proof-issues.js','/review-package.js','/cover-model.json','/reference-upload.js'])assert.equal((await fetch(origin+module)).status,200,module);
 }finally{if(child.exitCode===null){const exited=new Promise(resolve=>child.once('exit',resolve));child.kill();await exited;}}
});
