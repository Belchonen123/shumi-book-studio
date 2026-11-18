import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {mkdtemp,mkdir,readFile,writeFile,readdir,rm} from 'node:fs/promises';
import {zipSync,strToU8} from 'fflate';
import {referenceAssetNames,referenceStylePreview,ensureStyleReference,styleReferenceBuffer} from './reference-style-assets.mjs';
import {makeBook,options} from './core.mjs';
import {validateDesign} from './design.mjs';
import {createJobEngine} from './jobs.mjs';
import {inspectProjectPackage,inspectProjectPackageFile,restoreProjectPackage} from './project-packages.mjs';
import {sourceAssets} from '../public/cloud-export.js';
import {physicalPages,pagePlan} from '../public/page-model.js';

const root=fileURLToPath(new URL('../',import.meta.url)),work=path.resolve(root,'../../work'),id='playground-picturebook';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4fycFAAUdAkDkZFr5AAAAAElFTkSuQmCC','base64');
const input=()=>({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',referenceStyle:{id,variant:'alternating'}});
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function isolated(t){await mkdir(work,{recursive:true});const directory=await mkdtemp(path.join(work,'reference-assets-test-'));assert.equal(path.dirname(path.resolve(directory)),work);t.after(async()=>{assert.equal(path.dirname(path.resolve(directory)),work);await rm(directory,{recursive:true,force:true});});return directory;}

test('canonical style preview resolves a local named PNG, copies once and returns exact provider bytes',async t=>{
 const directory=await isolated(t),assets=path.join(directory,'assets'),book=makeBook(options(input())),source=await readFile(path.join(root,'reference-assets',referenceAssetNames[id]));
 assert.deepEqual(await referenceStylePreview(root,id),source);assert.equal(source.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
 const ensured=await ensureStyleReference(book,{root,assets});assert.equal(ensured,book);assert.equal(book.styleReference.presetId,id);assert.equal(book.styleReference.role,'visual-style-only');assert.equal(book.styleReference.width,source.readUInt32BE(16));assert.equal(book.styleReference.height,source.readUInt32BE(20));
 const first=structuredClone(book.styleReference),before=await readdir(assets);await ensureStyleReference(book,{root,assets});assert.deepEqual(book.styleReference,first);assert.deepEqual(await readdir(assets),before);assert.equal(before.length,1);
 assert.deepEqual(await styleReferenceBuffer(book,assets),source);assert.deepEqual(await readFile(path.join(assets,book.styleReference.file)),source);assert.equal(book.styleReference.url,'/assets/'+book.styleReference.file);
});

test('style name lookup and missing saved reference fail locally; no selection needs no artwork file',async t=>{
 const directory=await isolated(t),assets=path.join(directory,'assets'),plain=makeBook(options({...input(),referenceStyle:null})),before=JSON.stringify(plain);
 assert.equal(await ensureStyleReference(plain,{root,assets}),plain);assert.equal(await styleReferenceBuffer(plain,assets),undefined);assert.equal(JSON.stringify(plain),before);assert.deepEqual(await readdir(directory),[]);
 for(const name of ['https://example.com/remote.png','../../outside','missing']){await assert.rejects(referenceStylePreview(root,name),/saved reference style/);await assert.rejects(ensureStyleReference({...plain,referenceStyle:{id:name}},{root,assets}),/saved reference style/);}
 await assert.rejects(styleReferenceBuffer({...plain,referenceStyle:{id}},assets),/Save the selected reference style/);assert.deepEqual(await readdir(directory),[]);
});

test('core creation applies the selected preset, normalized format, rounded captions and explicit folio choice',()=>{
 for(const showPageNumbers of [false,true]){
  const settings=options({...input(),layout:'facing',referenceStyle:{id,variant:'full-image',showPageNumbers}}),book=makeBook(settings);
  assert.equal(book.layout,'overlay');assert.equal(book.format.pages,24);assert.deepEqual(book.format.trim,[8.5,8.5]);assert.equal(book.format.bleed,true);assert.equal(book.scenes.length,12);assert.equal(book.referenceStyle.variant,'full-image');assert.equal(book.referenceStyle.showPageNumbers,showPageNumbers);
  const pages=physicalPages(book);assert.equal(pages.length,24);
  for(const scene of book.scenes){validateDesign(scene.design);const story=scene.design.layers.find(layer=>layer.id==='story');assert.equal(story.radius,12.75);assert.equal(story.fillOpacity,.89);assert.equal(story.font,'Source Sans 3');assert.equal(story.text,scene.text);assert.equal(story.side,'art');}
  assert.ok(pages.filter(page=>page.scene).every(page=>Boolean(page.footer)===showPageNumbers));
 }
});

test('actual project ZIP restores current and historical style-reference links to new local asset names',async t=>{
 const directory=await isolated(t),assets=path.join(directory,'original-assets'),book=makeBook(options(input()));await ensureStyleReference(book,{root,assets});
 const styleFile=book.styleReference.file,styleBytes=await readFile(path.join(assets,styleFile));
 for(const filename of ['character.png','earlier-character.png','scene.png','earlier-scene.png','older-style.png'])await writeFile(path.join(assets,filename),png);
 book.revision=7;book.checks={editorial:true,tradition:true,rights:true,metadata:true};
 book.characterSheet={file:'character.png',url:'/assets/character.png',width:1,height:1,styleReference:styleFile,derivedFrom:'earlier-character.png'};
 book.characterHistory=[{file:'earlier-character.png',url:'/assets/earlier-character.png',width:1,height:1,styleReference:'older-style.png'}];
 book.scenes[0].image={file:'scene.png',url:'/assets/scene.png',width:1,height:1,reference:'character.png',styleReference:styleFile,derivedFrom:'earlier-scene.png'};
 book.scenes[0].imageHistory=[{file:'earlier-scene.png',url:'/assets/earlier-scene.png',width:1,height:1,reference:'earlier-character.png',styleReference:'older-style.png'}];
 const before=JSON.stringify(book),names=sourceAssets(book).map(asset=>asset.file);assert.ok(names.includes(styleFile));assert.ok(names.includes('older-style.png'),'Nested historical style links must also be in the source package.');assert.equal(names.length,6);
 const files={'book.json':strToU8(JSON.stringify(book)),'page-plan.json':strToU8(JSON.stringify(pagePlan(book)))};
 for(const filename of names)files['assets/'+filename]=await readFile(path.join(assets,filename));
 files['release-manifest.json']=strToU8(JSON.stringify({bookId:book.id,revision:book.revision,renderer:'isolated-style-roundtrip',files:Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,{bytes:bytes.length,sha256:hash(bytes)}]))}));
 const zip=zipSync(files),file=path.join(directory,'reference-style-project.zip');await writeFile(file,zip);
 const inspected=inspectProjectPackage(zip),streamed=await inspectProjectPackageFile(file);assert.equal(inspected.summary.manifestVerified,true);assert.equal(inspected.summary.assets,6);assert.deepEqual(streamed.summary,inspected.summary);
 const restored=restoreProjectPackage(streamed,{newBookId:randomUUID()}),restoredStyle=restored.book.styleReference.file;
 assert.notEqual(restoredStyle,styleFile);assert.deepEqual(restored.book.referenceStyle,book.referenceStyle);assert.equal(restored.book.characterSheet.styleReference,restoredStyle);assert.equal(restored.book.scenes[0].image.styleReference,restoredStyle);assert.equal(restored.book.scenes[0].image.reference,restored.book.characterSheet.file);
 assert.equal(restored.book.characterHistory[0].styleReference,restored.book.scenes[0].imageHistory[0].styleReference);assert.notEqual(restored.book.characterHistory[0].styleReference,'older-style.png');assert.deepEqual(Buffer.from(restored.assets.get(restoredStyle)),styleBytes);assert.deepEqual(Buffer.from(restored.assets.get(restored.book.characterHistory[0].styleReference)),png);
 assert.equal(restored.book.revision,1);assert.ok(Object.values(restored.book.checks).every(value=>!value));assert.equal(physicalPages(restored.book).length,24);assert.deepEqual(restored.book.scenes.map(scene=>scene.design),book.scenes.map(scene=>scene.design));
 const restoredAssets=path.join(directory,'restored-assets');await mkdir(restoredAssets);for(const [name,bytes]of restored.assets)await writeFile(path.join(restoredAssets,name),bytes);
 assert.deepEqual(await styleReferenceBuffer(restored.book,restoredAssets),styleBytes);const count=(await readdir(restoredAssets)).length;await ensureStyleReference(restored.book,{root,assets:restoredAssets});assert.equal((await readdir(restoredAssets)).length,count);assert.equal(JSON.stringify(book),before);
});

test('durable job settings preserve reference variant and folio choice across local reload without provider work',async t=>{
 const directory=path.join(await isolated(t),'jobs'),seen=[],adapter={async loadBook(){return null;},claimBook(){return()=>{};},async runStep({job}){seen.push(structuredClone(job.options));const error=new Error('Isolated configuration check pauses before any provider request.');error.code='PAUSE';throw error;}};
 const engine=await createJobEngine({directory,adapter});
 try{
  const request={options:{...input(),referenceStyle:{id,version:1,variant:'full-image',showPageNumbers:true}},quality:'print',scope:'foundation',workflow:'guided',writingMode:'standard',requestLimit:2,clientRequestId:randomUUID()},job=await engine.create(request);await engine.waitForIdle(job.id);
  const saved=await engine.get(job.id),expected={id,version:1,variant:'full-image',showPageNumbers:true};assert.deepEqual(saved.options.referenceStyle,expected);assert.deepEqual(seen[0].referenceStyle,expected);assert.equal(saved.requestsUsed,0);assert.deepEqual(saved.attempts,[]);
  const disk=JSON.parse(await readFile(path.join(directory,job.id+'.json'),'utf8'));assert.deepEqual(disk.options.referenceStyle,expected);await engine.shutdown();
  const reloaded=await createJobEngine({directory,adapter});try{assert.deepEqual((await reloaded.get(job.id)).options.referenceStyle,expected);assert.equal((await reloaded.create(request)).id,job.id);assert.equal(seen.length,1);}finally{await reloaded.shutdown();}
 }finally{await engine.shutdown();}
});
