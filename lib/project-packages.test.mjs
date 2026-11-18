import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {zipSync,strToU8} from 'fflate';
import {makeBook,options} from './core.mjs';
import {defaultDesign} from './design.mjs';
import {physicalPages} from '../public/page-model.js';
import {createProofRecord,createProofIssue,summarizeProofRecords} from './proof-records.mjs';
import {reviewPackage,reviewSheet} from '../public/review-package.js';
import {createRightsRecord} from './rights-records.mjs';
import {inspectProjectPackage,inspectProjectPackageFile,validateArchiveSize,restoreProjectPackage,PACKAGE_LIMITS} from './project-packages.mjs';
import {inspectProjectUpload} from './project-upload.mjs';
import {mkdtemp,writeFile,rm,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4fycFAAUdAkDkZFr5AAAAAElFTkSuQmCC','base64');
function fixture(){
 const book=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'facing'}));
 book.revision=7;book.checks={editorial:true,tradition:true,rights:true,metadata:true};
 book.characterSheet={file:'reference.png',url:'/assets/reference.png',width:1,height:1,derivedFrom:'previous.png'};
 book.characterHistory=[{file:'previous.png',url:'/assets/previous.png',width:1,height:1}];
 book.scenes[0].image={file:'scene.png',url:'/assets/scene.png',width:1,height:1,reference:'reference.png',derivedFrom:'original.png'};
 book.scenes[0].imageHistory=[{file:'original.png',url:'/assets/original.png',width:1,height:1,reference:'previous.png'}];
 book.productionSteps=[{jobId:randomUUID(),attemptId:randomUUID()}];
 const files={'book.json':strToU8(JSON.stringify(book)),'manuscript.txt':strToU8('Fixture text'),'assets/reference.png':png,'assets/previous.png':png,'assets/scene.png':png,'assets/original.png':png};
 return {book,files};
}
function withManifest(files,book){return {...files,'release-manifest.json':strToU8(JSON.stringify({bookId:book.id,revision:book.revision,renderer:'fixture',files:Object.fromEntries(Object.entries(files).map(([name,bytes])=>[name,{bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}]))}))};}
function central(data,name){let pos=data.indexOf(Buffer.from([80,75,1,2]));while(pos>=0){const length=data.readUInt16LE(pos+28);if(data.toString('utf8',pos+46,pos+46+length)===name)return pos;pos=data.indexOf(Buffer.from([80,75,1,2]),pos+46+length);}throw new Error('Fixture central header not found.');}

test('streamed file inspection verifies the same manifest, bytes and restored asset relationships',async()=>{
 const {book,files}=fixture(),zip=zipSync(withManifest({...files,'draft-interior.pdf':strToU8('%PDF-1.4 fixture')},book));
 const dir=await mkdtemp(path.join(tmpdir(),'shumi-stream-test-'));
 try{const file=path.join(dir,'book.zip');await writeFile(file,zip);const expected=inspectProjectPackage(zip),actual=await inspectProjectPackageFile(file);assert.deepEqual(actual.summary,expected.summary);assert.deepEqual(actual.book,expected.book);assert.deepEqual(actual.assets,expected.assets);assert.ok(Object.values(restoreProjectPackage(actual).book.checks).every(x=>!x));}
 finally{await rm(dir,{recursive:true,force:true});}
});

test('large-book limits reject oversized declarations before allocating expanded entries',()=>{
 assert.equal(PACKAGE_LIMITS.archiveBytes,384*1024*1024);assert.equal(PACKAGE_LIMITS.expandedBytes,512*1024*1024);
 assert.doesNotThrow(()=>validateArchiveSize(307921562));assert.throws(()=>validateArchiveSize(PACKAGE_LIMITS.archiveBytes+1),/384 MiB/);
 const {files}=fixture();for(const [name,size] of [['draft-interior.pdf',PACKAGE_LIMITS.entryBytes+1],['assets/reference.png',PACKAGE_LIMITS.assetBytes+1]]){const zip=Buffer.from(zipSync({...files,[name]:strToU8('bounded')}));zip.writeUInt32LE(size,central(zip,name)+24);assert.throws(()=>inspectProjectPackage(zip),/expanded size/);}
 const zip=Buffer.from(zipSync({...files,'draft-interior.pdf':strToU8('one'),'draft-cover.pdf':strToU8('two')}));for(const name of ['draft-interior.pdf','draft-cover.pdf'])zip.writeUInt32LE(PACKAGE_LIMITS.entryBytes,central(zip,name)+24);assert.throws(()=>inspectProjectPackage(zip),/expanded size/);
});

test('streamed decompression rejects dishonest size metadata without retaining inflated output',async()=>{
 const {files}=fixture(),zip=Buffer.from(zipSync({...files,'manuscript.txt':new Uint8Array(1024*1024)})),entry=central(zip,'manuscript.txt'),local=zip.readUInt32LE(entry+42);zip.writeUInt32LE(1,entry+24);zip.writeUInt32LE(1,local+22);
 const dir=await mkdtemp(path.join(tmpdir(),'shumi-bounded-test-'));try{const file=path.join(dir,'bad.zip');await writeFile(file,zip);await assert.rejects(inspectProjectPackageFile(file),/expanded size/);}finally{await rm(dir,{recursive:true,force:true});}
});

test('streamed uploads clean temporary files on success and failure and reject large Content-Length early',async()=>{
 const {book,files}=fixture(),zip=zipSync(withManifest(files,book)),dir=await mkdtemp(path.join(tmpdir(),'shumi-upload-test-'));
 const request=bytes=>Object.assign(Readable.from([bytes.subarray(0,101),bytes.subarray(101)]),{headers:{'content-type':'application/zip','content-length':String(bytes.length)}});
 try{assert.equal((await inspectProjectUpload(request(zip),{temporaryRoot:dir})).book.id,book.id);assert.deepEqual(await readdir(dir),[]);await assert.rejects(inspectProjectUpload(request(zip.subarray(0,110)),{temporaryRoot:dir}),/directory/);assert.deepEqual(await readdir(dir),[]);const large=request(zip);large.headers['content-length']=String(PACKAGE_LIMITS.archiveBytes+1);await assert.rejects(inspectProjectUpload(large,{temporaryRoot:dir}),e=>e.status===413);assert.deepEqual(await readdir(dir),[]);}
 finally{await rm(dir,{recursive:true,force:true});}
});

test('portable export restores a separate editable project with all asset relationships remapped and approvals reset',()=>{
 const {book,files}=fixture(),before=JSON.stringify(book),zip=zipSync(withManifest(files,book)),inspected=inspectProjectPackage(zip),newBookId=randomUUID();
 assert.equal(inspected.summary.manifestVerified,true);assert.equal(inspected.summary.assets,4);assert.equal(inspected.summary.sourceRevision,7);
 const restored=restoreProjectPackage(inspected,{newBookId,now:'2026-11-18T12:00:00Z'});
 assert.equal(restored.book.id,newBookId);assert.equal(restored.book.revision,1);assert.deepEqual(restored.book.scenes[0].design,book.scenes[0].design);
 assert.equal(restored.book.importedFrom.bookId,book.id);assert.equal(restored.book.importedFrom.revision,7);assert.equal(restored.book.importedFrom.packageHash,inspected.packageHash);
 assert.ok(Object.values(restored.book.checks).every(value=>value===false));assert.equal(restored.book.productionSteps,undefined);
 const image=restored.book.scenes[0].image,previous=restored.book.scenes[0].imageHistory[0];
 assert.equal(image.reference,restored.book.characterSheet.file);assert.equal(image.derivedFrom,previous.file);assert.equal(previous.reference,restored.book.characterHistory[0].file);
 assert.equal(restored.book.characterSheet.derivedFrom,restored.book.characterHistory[0].file);
 for(const [name,bytes] of restored.assets){assert.ok(name.startsWith(newBookId+'-'));assert.deepEqual(Buffer.from(bytes),png);assert.ok(!files['assets/'+name]);}
 assert.equal(image.url,'/assets/'+image.file);assert.equal(JSON.stringify(book),before);
 assert.throws(()=>restoreProjectPackage(inspected,{newBookId:book.id}),/new book ID/);
});

test('legacy ZIPs remain importable without inventing verified manifests or human approvals',()=>{
 const {book,files}=fixture(),result=inspectProjectPackage(zipSync(files,{level:0}));
 assert.equal(result.summary.manifestVerified,false);assert.equal(result.summary.warnings.length,1);
 assert.equal(result.book.id,book.id);assert.equal(result.summary.reviewMarksReset,true);
});

test('manifest covers every entry and detects changed bytes, size and book identity',()=>{
 const {book,files}=fixture(),archive=withManifest(files,book);
 assert.throws(()=>inspectProjectPackage(zipSync({...archive,'manuscript.txt':strToU8('Changed text')})),/manifest checksum or size mismatch/);
 assert.throws(()=>inspectProjectPackage(zipSync({...archive,'READ-ME.txt':strToU8('Unlisted')})),/manifest omits/);
 const manifest=JSON.parse(new TextDecoder().decode(archive['release-manifest.json']));manifest.bookId=randomUUID();
 assert.throws(()=>inspectProjectPackage(zipSync({...archive,'release-manifest.json':strToU8(JSON.stringify(manifest))})),/does not match/);
});

test('unsafe names, duplicate paths, symlinks and encrypted entries are rejected before decompression',()=>{
 const {files}=fixture();for(const name of ['../book.json','assets/../../escape.png','/absolute.png','C:\\outside.png','run.js'])assert.throws(()=>inspectProjectPackage(zipSync({...files,[name]:strToU8('no')})),/Unsafe/);
 const duplicate=Buffer.from(zipSync({...files,'manuscripx.txt':strToU8('Duplicate')}));let at=duplicate.indexOf('manuscripx.txt');while(at>=0){duplicate.write('manuscript.txt',at);at=duplicate.indexOf('manuscripx.txt',at+1);}assert.throws(()=>inspectProjectPackage(duplicate),/duplicate/);
 const symlink=Buffer.from(zipSync(files)),entry=central(symlink,'assets/reference.png');symlink.writeUInt32LE((0xa1ff<<16)>>>0,entry+38);assert.throws(()=>inspectProjectPackage(symlink),/Links and special/);
 const encrypted=Buffer.from(zipSync(files)),location=central(encrypted,'book.json');encrypted.writeUInt16LE(encrypted.readUInt16LE(location+8)|1,location+8);assert.throws(()=>inspectProjectPackage(encrypted),/Encrypted/);
});

test('expanded size declarations and dishonest tiny sizes cannot bypass bounded decompression',()=>{
 const {files}=fixture();const oversized=Buffer.from(zipSync(files)),header=central(oversized,'book.json');oversized.writeUInt32LE(PACKAGE_LIMITS.bookBytes+1,header+24);assert.throws(()=>inspectProjectPackage(oversized),/expanded size/);
 const bomb=Buffer.from(zipSync({...files,'manuscript.txt':new Uint8Array(1024*1024)})),entry=central(bomb,'manuscript.txt'),local=bomb.readUInt32LE(entry+42);bomb.writeUInt32LE(1,entry+24);bomb.writeUInt32LE(1,local+22);
 assert.throws(()=>inspectProjectPackage(bomb),/safely decompress/);
 const truncated=zipSync(files).slice(0,-12);assert.throws(()=>inspectProjectPackage(truncated),/directory/);
});

test('missing originals, corrupt PNGs, malformed book schema and unsupported designs cannot be restored',()=>{
 const {book,files}=fixture(),missing={...files};delete missing['assets/original.png'];assert.throws(()=>inspectProjectPackage(zipSync(missing)),/original artwork is missing/);
 const corrupt=Buffer.from(png);corrupt[40]^=1;assert.throws(()=>inspectProjectPackage(zipSync({...files,'assets/reference.png':corrupt})),/PNG checksum/);
 const bad=structuredClone(book);bad.scenes[0].design.layers[0].font='Injected font';assert.throws(()=>inspectProjectPackage(zipSync({...files,'book.json':strToU8(JSON.stringify(bad))})),/Invalid text layer/);
 bad.scenes=bad.scenes.slice(1);assert.throws(()=>inspectProjectPackage(zipSync({...files,'book.json':strToU8(JSON.stringify(bad))})),/length must match/);
 const dimension=structuredClone(book);dimension.characterSheet.width=100;assert.throws(()=>inspectProjectPackage(zipSync({...files,'book.json':strToU8(JSON.stringify(dimension))})),/dimensions disagree/);
});

test('optional story craft survives import and malformed guidance is rejected',()=>{
 const {book,files}=fixture();book.storyCraft={storyPromise:'A story of belonging.',emotionalArc:'Uncertainty becomes connection.',readAloudNotes:'Pause at the page turns.',scenePurposes:Array.from({length:12},(_,i)=>'Purpose '+(i+1))};
 const inspected=inspectProjectPackage(zipSync({...files,'book.json':strToU8(JSON.stringify(book))}));assert.deepEqual(restoreProjectPackage(inspected).book.storyCraft,book.storyCraft);
 book.storyCraft.scenePurposes.pop();assert.throws(()=>inspectProjectPackage(zipSync({...files,'book.json':strToU8(JSON.stringify(book))})),/one purpose for each/);
});

test('converted facing, overlay and blank-back editions preserve assets and require matching physical page counts',()=>{
 for(const layout of ['facing','overlay','single']){
  const {book,files}=fixture();book.layout=layout;book.format.pages=layout==='overlay'?24:32;for(const scene of book.scenes)scene.design=defaultDesign(scene.text,layout);
  const archive={...files,'book.json':strToU8(JSON.stringify(book))},restored=restoreProjectPackage(inspectProjectPackage(zipSync(withManifest(archive,book))));
  assert.equal(restored.book.layout,layout);assert.equal(physicalPages(restored.book).length,book.format.pages);assert.equal(restored.assets.size,4);
  if(layout==='overlay'){const storyPages=physicalPages(restored.book).filter(page=>page.scene);assert.equal(storyPages.length,12);assert.ok(storyPages.every(page=>page.side==='art'));assert.deepEqual(storyPages.map(page=>page.number),Array.from({length:12},(_,i)=>i+4));}
  book.format.pages=layout==='overlay'?32:24;assert.throws(()=>inspectProjectPackage(zipSync({...files,'book.json':strToU8(JSON.stringify(book))})),/print format|page count/);
 }
});

test('portable review decisions and page issues restore only as historical untrusted sidecar context',()=>{
 const {book,files}=fixture(),record=createProofRecord(book,{expectedRevision:7,reviewer:'Source Reviewer',category:'rights',decision:'approved',note:'A source decision, not approval of imported work.'}),issue=createProofIssue(book,{expectedRevision:7,pageId:'scene-1-text',reviewer:'Source Reviewer',category:'editorial',severity:'blocker',note:'An unresolved source issue.'});
 const context=reviewPackage(book,summarizeProofRecords(book,[record],[issue])),withReviews={...files,'review-records.json':strToU8(JSON.stringify(context)),'review-sheet.txt':strToU8(reviewSheet(context))},restored=restoreProjectPackage(inspectProjectPackage(zipSync(withManifest(withReviews,book))));
 assert.equal(restored.summary.historicalReviews,1);assert.equal(restored.summary.historicalIssues,1);assert.equal(restored.importedContexts[0].trusted,false);assert.equal(restored.importedContexts[0].records[0].current,false);assert.equal(restored.importedContexts[0].issues[0].current,false);assert.ok(Object.values(restored.book.checks).every(value=>!value));assert.equal(restored.book.reviewContext,undefined);
});

test('a rights-only review package keeps historical statements without assigning them to remapped new assets',()=>{
 const {book,files}=fixture(),record=createRightsRecord(book,{expectedRevision:7,assetId:'reference.png',basis:'needs-review',creator:'',source:'Uploaded source',licenseUrl:'',note:'Establish permission before publication.',recordedBy:'Source Publisher'}),context=reviewPackage(book,summarizeProofRecords(book,[],[],[],[record])),archive={...files,'review-records.json':strToU8(JSON.stringify(context)),'review-sheet.txt':strToU8(reviewSheet(context))};
 const restored=restoreProjectPackage(inspectProjectPackage(zipSync(withManifest(archive,book))));assert.equal(restored.summary.historicalRightsRecords,1);assert.equal(restored.importedContexts[0].rightsRecords[0].assetId,'reference.png');assert.notEqual(restored.book.characterSheet.file,'reference.png');assert.equal(restored.importedContexts[0].rightsRecords[0].trusted,false);assert.deepEqual(summarizeProofRecords(restored.book).rightsRecords,[]);
});
