import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {randomUUID,createHash} from 'node:crypto';
import {unzipSync,strFromU8} from 'fflate';
import {makeBook,options} from './core.mjs';
const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),work=path.resolve(app,'../../work');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4fycFAAUdAkDkZFr5AAAAAElFTkSuQmCC','base64');
async function freePort(){const s=createServer();await new Promise(resolve=>s.listen(0,'127.0.0.1',resolve));const port=s.address().port;await new Promise(resolve=>s.close(resolve));return port;}
test('local rights records append safely, replacement art starts unrecorded, and exported evidence imports only as historical context',{timeout:120000},async()=>{
 await mkdir(work,{recursive:true});const data=await mkdtemp(path.join(work,'rights-http-')),envFile=path.join(data,'empty.env');await Promise.all([mkdir(path.join(data,'library')),mkdir(path.join(data,'assets')),writeFile(envFile,'')]);const b=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'overlay'})),assetId=b.id+'-characters-'+randomUUID()+'.png';b.characterSheet={file:assetId,url:'/assets/'+assetId,width:1,height:1,model:'gpt-image-2'};b.provenance.images='AI-generated artwork';await Promise.all([writeFile(path.join(data,'library',b.id+'.json'),JSON.stringify(b)),writeFile(path.join(data,'assets',assetId),png)]);
 const port=await freePort(),origin='http://127.0.0.1:'+port;let log='';const child=spawn(process.execPath,['server.mjs'],{cwd:app,env:{...process.env,PORT:String(port),SHUMI_DATA_DIR:data,SHUMI_ENV_FILE:envFile,OPENAI_API_KEY:''},windowsHide:true,stdio:['ignore','pipe','pipe']});child.stdout.on('data',chunk=>log+=chunk);child.stderr.on('data',chunk=>log+=chunk);
 const api=async(url,method='GET',body)=>{const response=await fetch(origin+url,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});return {status:response.status,data:await response.json()};};
 try{
  for(let i=0;!log.includes('Shumi Book Studio');i++){if(child.exitCode!==null||i>200)throw new Error(log||'Fixture startup failed');await new Promise(resolve=>setTimeout(resolve,20));}
  const route='/api/books/'+b.id,initial=await api(route+'/rights');assert.equal(initial.data.unrecordedActiveAssets,1);
  const input={expectedRevision:1,expectedRecordId:null,assetId,basis:'licensed',creator:'Fixture Illustrator',source:'Contract in publisher files',licenseUrl:'https://example.test/terms',note:'Publisher must check permitted use.',recordedBy:'Fixture Publisher'},first=await api(route+'/rights','POST',input);assert.equal(first.status,201);const record=first.data.rightsRecords[0];assert.deepEqual(first.data.currentApproved,[]);
  assert.equal((await api(route+'/rights','POST',input)).status,409);assert.equal((await api(route+'/rights','POST',{...input,expectedRecordId:record.id,assetId:'not-present.png'})).status,400);
  const second=await api(route+'/rights','POST',{...input,expectedRecordId:record.id,basis:'needs-review',note:'Recheck the scope of permission.'});assert.equal(second.status,201);assert.equal(second.data.rightsRecords.length,2);assert.equal(second.data.rightsRecords[0].supersedes,record.id);assert.equal((await api(route)).data.revision,1);
  const uploaded=await api(route+'/upload-reference','POST',{revision:1,png:png.toString('base64'),originalName:'new-reference.png',originalType:'image/png',sourceWidth:1,sourceHeight:1});assert.equal(uploaded.status,200);assert.equal(uploaded.data.revision,2);assert.match(uploaded.data.provenance.images,/AI-generated artwork/);
  const after=await api(route+'/rights');assert.equal(after.data.rightsAssets.find(asset=>asset.assetId===uploaded.data.characterSheet.file).latestRecord,null);assert.equal(after.data.rightsRecords[0].activeAsset,false);assert.equal(after.data.rightsRecords[0].assetPresent,true);
  const response=await fetch(origin+route+'/export',{method:'POST',headers:{'Content-Type':'application/json'},body:'{"print":false}'});assert.equal(response.status,200);const zip=new Uint8Array(await response.arrayBuffer()),files=unzipSync(zip),context=JSON.parse(strFromU8(files['review-records.json'])),manifest=JSON.parse(strFromU8(files['release-manifest.json']));assert.equal(context.rightsRecords.length,2);assert.match(strFromU8(files['review-sheet.txt']),/Recheck the scope of permission/);for(const name of ['review-records.json','review-sheet.txt'])assert.equal(manifest.files[name].sha256,createHash('sha256').update(files[name]).digest('hex'));
  const importedResponse=await fetch(origin+'/api/import/project',{method:'POST',headers:{'Content-Type':'application/zip'},body:zip}),imported=await importedResponse.json();assert.equal(importedResponse.status,201,JSON.stringify(imported));assert.equal(imported.summary.historicalRightsRecords,2);const restored=await api('/api/books/'+imported.book.id+'/proofs');assert.equal(restored.data.rightsRecords.length,0);assert.ok(restored.data.rightsAssets.every(asset=>asset.latestRecord===null));assert.equal(restored.data.importedContexts[0].rightsRecords[0].trusted,false);assert.deepEqual(restored.data.currentApproved,[]);assert.equal((await api(route)).data.revision,2);
 }finally{if(child.exitCode===null){const exited=new Promise(resolve=>child.once('exit',resolve));child.kill();await exited;}}
});
