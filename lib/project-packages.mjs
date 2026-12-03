import {remapAssetDependencyStamp} from './change-tracking.mjs';
import {normalizeSceneCount} from '../public/book-length.js';
import {createHash,randomUUID} from 'node:crypto';
import {inflateRawSync,createInflateRaw} from 'node:zlib';
import {open,stat as statFile} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {normalizeReferenceStyle} from '../public/reference-styles.js';
import {options,layoutForSave} from './core.mjs';
import {validateDesign} from './design.mjs';
import {validateEditorial} from './editorial.mjs';
import {validateCoverDesign} from './cover-design.mjs';
import {historicalReviewContexts} from './proof-records.mjs';

export const PACKAGE_LIMITS=Object.freeze({archiveBytes:384*1024*1024,expandedBytes:512*1024*1024,entryBytes:256*1024*1024,assetBytes:32*1024*1024,entries:512,bookBytes:8*1024*1024,directoryBytes:2*1024*1024});
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const assetName=/^[a-z0-9-]+\.png$/;
const allowedRoot=new Set(['book.json','release-manifest.json','page-plan.json','cover-plan.json','review-records.json','review-sheet.txt','preflight.json','kdp-metadata.json','kdp-posting-sheet.txt','illustration-briefs.json','manuscript.txt','READ-ME.txt','draft-interior.pdf','print-interior.pdf','draft-cover.pdf','paperback-cover.pdf','hardcover-cover.pdf']);
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const crcTable=Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=(n&1)?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crcUpdate(crc,bytes){for(let i=0;i<bytes.length;i++)crc=crcTable[(crc^bytes[i])&255]^(crc>>>8);return crc;}
function crc32(bytes){return (crcUpdate(0xffffffff,bytes)^0xffffffff)>>>0;}
function fail(message){const error=new Error('Project import: '+message);error.status=400;throw error;}
function safeName(name){return allowedRoot.has(name)||name==='assets/'||(name.startsWith('assets/')&&assetName.test(name.slice(7)));}
function readJSON(bytes,label){try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{fail(label+' must contain valid UTF-8 JSON.');}}
export function validateArchiveSize(size){if(!Number.isSafeInteger(size)||size<22)fail('ZIP file is incomplete.');if(size>PACKAGE_LIMITS.archiveBytes)fail('ZIP files may be at most 384 MiB.');}
function zipDirectoryLocation(data,archiveBytes,baseOffset=0){
 let end=-1;
 for(let p=data.length-22;p>=Math.max(0,data.length-65557);p--)if(data.readUInt32LE(p)===0x06054b50&&p+22+data.readUInt16LE(p+20)===data.length){end=p;break;}
 if(end<0)fail('ZIP directory is missing.');
 const count=data.readUInt16LE(end+10),directoryBytes=data.readUInt32LE(end+12),directoryOffset=data.readUInt32LE(end+16);
 if(data.readUInt16LE(end+4)||data.readUInt16LE(end+6)||data.readUInt16LE(end+8)!==count)fail('Multipart ZIP files are unsupported.');
 if(!count||count===65535||count>PACKAGE_LIMITS.entries||directoryOffset===0xffffffff||directoryBytes>PACKAGE_LIMITS.directoryBytes||directoryOffset+directoryBytes!==end+baseOffset||directoryOffset+directoryBytes>archiveBytes)fail('ZIP directory is unsupported or exceeds the bounded 512-entry limit.');
 return {count,directoryBytes,directoryOffset};
}
function parseDirectory(data,{count,directoryOffset}){
 const entries=[],names=new Set();let position=0,total=0;const end=data.length;
 for(let i=0;i<count;i++){
  if(position+46>end||data.readUInt32LE(position)!==0x02014b50)fail('ZIP directory entry is invalid.');
  const flags=data.readUInt16LE(position+8),method=data.readUInt16LE(position+10),crc=data.readUInt32LE(position+16),compressed=data.readUInt32LE(position+20),size=data.readUInt32LE(position+24),nameLength=data.readUInt16LE(position+28),extraLength=data.readUInt16LE(position+30),commentLength=data.readUInt16LE(position+32),disk=data.readUInt16LE(position+34),attributes=data.readUInt32LE(position+38),offset=data.readUInt32LE(position+42),next=position+46+nameLength+extraLength+commentLength;
  if(next>end)fail('ZIP directory entry is truncated.');
  let name;try{name=new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(position+46,position+46+nameLength));}catch{fail('ZIP filenames must use UTF-8.');}
  if(!safeName(name)||names.has(name))fail('Unsafe, duplicate, or unsupported ZIP entry: '+name.slice(0,120));
  names.add(name);
  if(disk||flags&~0x080e||![0,8].includes(method)||offset===0xffffffff||size===0xffffffff||compressed===0xffffffff)fail('Encrypted, ZIP64, or unsupported compressed entries are not accepted.');
  const fileType=(attributes>>>16)&0xf000;
  if(fileType&&fileType!==(name.endsWith('/')?0x4000:0x8000))fail('Links and special files are not accepted.');
  const limit=name==='book.json'||name==='release-manifest.json'?PACKAGE_LIMITS.bookBytes:name==='review-records.json'?16*1024*1024:name.startsWith('assets/')?PACKAGE_LIMITS.assetBytes:PACKAGE_LIMITS.entryBytes;
  total+=size;if(size>limit||total>PACKAGE_LIMITS.expandedBytes||(name.endsWith('/')&&(size||compressed)))fail('ZIP expanded size exceeds the import limits.');
  if(offset+30>directoryOffset)fail('ZIP local header is invalid.');
  entries.push({name,flags,method,size,compressed,crc,offset});position=next;
 }
 if(position!==end)fail('ZIP directory size does not match its entries.');
 return {entries,total};
}
function validateLocalHeader(entry,local,directoryOffset){
 if(local.length<30||local.readUInt32LE(0)!==0x04034b50)fail('ZIP local header is invalid.');
 const localFlags=local.readUInt16LE(6),localMethod=local.readUInt16LE(8),localNameLength=local.readUInt16LE(26),localExtraLength=local.readUInt16LE(28),start=entry.offset+30+localNameLength+localExtraLength;
 if(localFlags!==entry.flags||localMethod!==entry.method||start+entry.compressed>directoryOffset||!local.subarray(30,30+localNameLength).equals(Buffer.from(entry.name,'utf8')))fail('ZIP headers do not agree.');
 if(!(entry.flags&8)&&(local.readUInt32LE(14)!==entry.crc||local.readUInt32LE(18)!==entry.compressed||local.readUInt32LE(22)!==entry.size))fail('ZIP size or checksum headers do not agree.');
 Object.assign(entry,{start,end:start+entry.compressed});
}
function validateRanges(entries){
 const ranges=[...entries].sort((a,b)=>a.offset-b.offset);for(let i=1;i<ranges.length;i++)if(ranges[i].offset<ranges[i-1].end)fail('Overlapping ZIP entries are not accepted.');
}
function zipEntries(input){
 if(!(input instanceof Uint8Array))fail('Choose a ZIP file.');validateArchiveSize(input.byteLength);
 const data=Buffer.from(input.buffer,input.byteOffset,input.byteLength),location=zipDirectoryLocation(data,data.length),{entries,total}=parseDirectory(data.subarray(location.directoryOffset,location.directoryOffset+location.directoryBytes),location);
 for(const entry of entries)validateLocalHeader(entry,data.subarray(entry.offset,location.directoryOffset),location.directoryOffset);
 validateRanges(entries);
 return {data,entries,total};
}
function validatePNG(bytes,name){
 const data=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength),signature=Buffer.from([137,80,78,71,13,10,26,10]);
 if(data.length<45||!data.subarray(0,8).equals(signature)||data.toString('ascii',12,16)!=='IHDR'||data.readUInt32BE(8)!==13)fail('Invalid PNG artwork: '+name);
 const width=data.readUInt32BE(16),height=data.readUInt32BE(20);
 if(!width||!height||width>16384||height>16384||width*height>64*1024*1024)fail('Artwork dimensions exceed the 64-megapixel limit.');
 let position=8,ended=false,hasData=false;
 while(position+12<=data.length){const size=data.readUInt32BE(position),end=position+12+size;if(end>data.length)fail('Truncated PNG artwork: '+name);const kind=data.toString('ascii',position+4,position+8);if(crc32(data.subarray(position+4,end-4))!==data.readUInt32BE(end-4))fail('PNG checksum mismatch: '+name);if(kind==='IDAT')hasData=true;if(kind==='IEND'){if(size||end!==data.length)fail('Invalid PNG ending: '+name);ended=true;break;}position=end;}
 if(!ended||!hasData)fail('Incomplete PNG artwork: '+name);
 return {width,height};
}
function validateBook(raw,assets){
 if(!raw||typeof raw!=='object'||Array.isArray(raw)||!uuid.test(raw.id)||!Number.isInteger(raw.revision)||raw.revision<1)fail('The source book ID or revision is invalid.');
 const text=(value,label,min,max)=>{if(typeof value!=='string'||value.length<min||value.length>max)fail(label+' has an invalid length.');return value;};
 text(raw.title,'Title',3,100);let sceneCount,settings;try{sceneCount=normalizeSceneCount(raw.scenes?.length);if(!Array.isArray(raw.scenes)||raw.sceneCount!==undefined&&raw.sceneCount!==sceneCount)throw new Error('Saved story length must match all original scenes.');settings=options({...raw,sceneCount,layout:raw.layout||'facing'});}catch(error){fail(error.message);}
 if(raw.collection!==settings.story.collection)fail('Collection does not match the catalogue story.');
 const book=structuredClone(raw);book.sceneCount=sceneCount;book.layout=settings.layout;delete book.preflight;
 try{const structure=layoutForSave(raw,book);book.format=structure.format;if(structure.pageSequence!==undefined)book.pageSequence=structure.pageSequence;}catch(error){fail(error.message);}
 delete book.reviewContext;
 try{if(book.editorial!==undefined)book.editorial=validateEditorial(book.editorial,book);if(book.coverDesign!==undefined)book.coverDesign=validateCoverDesign(book.coverDesign,book);}catch(error){fail(error.message);}
 const needed=new Set(),dimensions=new Map();
 const file=name=>{if(typeof name!=='string'||!assetName.test(name)||!assets.has(name))fail('Required original artwork is missing or unsafe: '+String(name).slice(0,120));needed.add(name);if(!dimensions.has(name))dimensions.set(name,validatePNG(assets.get(name),name));return dimensions.get(name);};
 const asset=record=>{
  if(record===null||record===undefined)return null;
  if(typeof record!=='object'||Array.isArray(record))fail('Invalid artwork record.');
  const actual=file(record.file);if(record.width!==actual.width||record.height!==actual.height)fail('Artwork dimensions disagree with its PNG: '+record.file);
  for(const key of ['reference','derivedFrom','styleReference'])if(record[key]!==undefined&&record[key]!==null)file(record[key]);
  return {...record,url:'/assets/'+record.file};
 };
 const history=(items,label)=>{if(items===undefined)return [];if(!Array.isArray(items)||items.length>200||items.some(item=>!item))fail(label+' must contain at most 200 valid artwork versions.');return items.map(asset);};
 for(const [i,scene] of book.scenes.entries()){
  if(!scene||scene.index!==i+1)fail('Scene order is invalid.');text(scene.text,'Scene text',1,2400);text(scene.art,'Illustration brief',1,2400);text(scene.source,'Scene source',0,2000);
  try{scene.design=validateDesign(scene.design);}catch(error){fail(error.message);}
  scene.image=asset(scene.image);scene.imageHistory=history(scene.imageHistory,'Scene history');
 }
 if(book.referenceStyle)book.referenceStyle=normalizeReferenceStyle(book.referenceStyle);if(book.styleReference)book.styleReference=asset(book.styleReference);book.characterSheet=asset(book.characterSheet);book.characterHistory=history(book.characterHistory,'Character history');
 text(book.reference,'Source passage',1,2000);text(book.theme,'Theme',1,1000);text(book.parentNote,'Caregiver note',0,10000);text(book.characterGuide,'Character guide',0,10000);
 if(!Array.isArray(book.discussion)||book.discussion.length>20)fail('Discussion questions are invalid.');book.discussion.forEach(item=>text(item,'Discussion question',0,2000));
 if(book.storyCraft!==undefined){const craft=book.storyCraft;if(!craft||typeof craft!=='object'||Array.isArray(craft))fail('Story craft is invalid.');for(const [key,max] of [['storyPromise',1000],['emotionalArc',1500],['readAloudNotes',1500]])text(craft[key],'Story craft '+key,1,max);if(!Array.isArray(craft.scenePurposes)||craft.scenePurposes.length!==sceneCount)fail('Story craft needs one purpose for each of the '+sceneCount+' scenes.');for(const purpose of craft.scenePurposes)text(purpose,'Scene purpose',1,500);}
 if(!book.metadata||typeof book.metadata!=='object'||Array.isArray(book.metadata))fail('Metadata is missing.');
 for(const key of ['author','imprint'])text(book.metadata[key],'Metadata '+key,0,120);
 text(book.metadata.description,'Description',0,4000);text(book.metadata.series,'Series',0,240);text(book.metadata.language,'Language',1,120);
 if(!Array.isArray(book.metadata.keywords)||book.metadata.keywords.length>7)fail('Use at most seven keyword phrases.');book.metadata.keywords.forEach(item=>text(item,'Keyword',0,50));
 if(!book.provenance||typeof book.provenance!=='object'||Array.isArray(book.provenance))fail('Provenance is missing.');
 for(const key of ['text','images','translation','rights'])text(book.provenance[key],'Provenance '+key,0,6000);
 if(!Array.isArray(book.history)||book.history.length>2000)fail('Book history is invalid.');
 for(const item of book.history){if(!item||typeof item!=='object')fail('History entry is invalid.');text(item.action,'History action',0,2000);text(item.at,'History date',1,100);}
 return {book,needed};
}
export function inspectProjectPackage(zipBytes){
 const {data,entries,total}=zipEntries(zipBytes),retained=new Map(),digests=new Map();
 for(const entry of entries){
  if(entry.name.endsWith('/'))continue;
  let bytes;try{const compressed=data.subarray(entry.start,entry.end);bytes=entry.method===0?compressed:inflateRawSync(compressed,{maxOutputLength:Math.max(1,entry.size)});}catch{fail('Cannot safely decompress '+entry.name+'.');}
  if(bytes.length!==entry.size||crc32(bytes)!==entry.crc)fail('ZIP checksum or expanded size mismatch: '+entry.name);
  digests.set(entry.name,{bytes:bytes.length,sha256:hash(bytes)});
  if(['book.json','release-manifest.json','review-records.json'].includes(entry.name)||entry.name.startsWith('assets/'))retained.set(entry.name,bytes);
 }
 return finishInspection({retained,digests,archiveBytes:data.length,total,packageHash:hash(data)});
}
function finishInspection({retained,digests,archiveBytes,total,packageHash}){
 if(!retained.has('book.json'))fail('This ZIP does not contain the editable book.json source.');
 const raw=readJSON(retained.get('book.json'),'book.json'),manifestBytes=retained.get('release-manifest.json');
 if(manifestBytes){
  const manifest=readJSON(manifestBytes,'release-manifest.json');
  if(!manifest||manifest.bookId!==raw.id||manifest.revision!==raw.revision||!manifest.files||typeof manifest.files!=='object'||Array.isArray(manifest.files))fail('Release manifest does not match the source book.');
  for(const [name,expected] of Object.entries(manifest.files)){
   const actual=digests.get(name);if(name==='release-manifest.json'||!actual||!expected||expected.bytes!==actual.bytes||typeof expected.sha256!=='string'||expected.sha256.toLowerCase()!==actual.sha256)fail('Release manifest checksum or size mismatch: '+name.slice(0,120));
  }
  for(const name of digests.keys())if(name!=='release-manifest.json'&&!Object.hasOwn(manifest.files,name))fail('Release manifest omits '+name+'.');
 }
 const allAssets=new Map([...retained].filter(([name])=>name.startsWith('assets/')).map(([name,bytes])=>[name.slice(7),bytes]));
 const {book,needed}=validateBook(raw,allAssets),assets=new Map([...needed].map(name=>[name,allAssets.get(name)]));
 const summary={title:book.title,sourceBookId:book.id,sourceRevision:book.revision,collection:book.collection,layout:book.layout,pages:book.format.pages,scenes:book.scenes.length,assets:assets.size,assetBytes:[...assets.values()].reduce((sum,bytes)=>sum+bytes.length,0),archiveBytes,expandedBytes:total,manifestVerified:Boolean(manifestBytes),packageHash,warnings:manifestBytes?[]:['This older package has no release manifest; original archive checksums were checked.'],reviewMarksReset:true};
 const contextBytes=retained.get('review-records.json'),importedContexts=contextBytes?historicalReviewContexts(readJSON(contextBytes,'review-records.json'),packageHash):[];
 summary.historicalReviews=importedContexts.reduce((n,source)=>n+source.records.length,0);summary.historicalIssues=importedContexts.reduce((n,source)=>n+source.issues.length,0);
 summary.historicalRightsRecords=importedContexts.reduce((n,source)=>n+(source.rightsRecords||[]).length,0);
 if(importedContexts.length)summary.warnings.push('Imported reviews, page issues and rights statements are historical, untrusted context; they do not approve or verify rights for this new book.');
 return {book,assets,summary,sourceBookId:book.id,packageHash,importedContexts};
}
// Local uploads are spooled to a private temporary file. Large PDFs are hashed and
// CRC-checked in 64 KiB chunks; only bounded source records and original PNGs remain
// in memory for restoration. No archive entry is extracted to its supplied path.
export async function inspectProjectPackageFile(filename){
 const file=await open(filename,'r');
 try{
  const stat=await file.stat();if(!stat.isFile())fail('Choose a regular ZIP file.');validateArchiveSize(stat.size);
  async function readAt(position,length){
   if(!Number.isSafeInteger(position)||!Number.isSafeInteger(length)||position<0||length<0||position+length>stat.size)fail('ZIP header range is invalid.');
   const bytes=Buffer.alloc(length);let done=0;while(done<length){const {bytesRead}=await file.read(bytes,done,length-done,position+done);if(!bytesRead)fail('ZIP file is incomplete.');done+=bytesRead;}return bytes;
  }
  const tailSize=Math.min(stat.size,65557),location=zipDirectoryLocation(await readAt(stat.size-tailSize,tailSize),stat.size,stat.size-tailSize),{entries,total}=parseDirectory(await readAt(location.directoryOffset,location.directoryBytes),location);
  for(const entry of entries){const header=await readAt(entry.offset,30);if(header.readUInt32LE(0)!==0x04034b50)fail('ZIP local header is invalid.');const nameLength=header.readUInt16LE(26),local=Buffer.concat([header,await readAt(entry.offset+30,nameLength)]);validateLocalHeader(entry,local,location.directoryOffset);}
  validateRanges(entries);
  const retained=new Map(),digests=new Map();
  for(const entry of entries){
   if(entry.name.endsWith('/'))continue;
   const keep=['book.json','release-manifest.json','review-records.json'].includes(entry.name)||entry.name.startsWith('assets/'),chunks=[],digest=createHash('sha256');let size=0,crc=0xffffffff;
   const compressed=entry.compressed?createReadStream(filename,{start:entry.start,end:entry.end-1,highWaterMark:65536}):null;
   const inflate=entry.method===8?createInflateRaw({chunkSize:65536}):null;
   const stream=compressed?(inflate?compressed.pipe(inflate):compressed):null;
   if(inflate&&compressed)compressed.on('error',error=>inflate.destroy(error));
   try{
    if(stream)for await(const chunk of stream){size+=chunk.length;if(size>entry.size)fail('ZIP expanded size exceeds its declared limit: '+entry.name);crc=crcUpdate(crc,chunk);digest.update(chunk);if(keep)chunks.push(chunk);}
    if(size!==entry.size||((crc^0xffffffff)>>>0)!==entry.crc)fail('ZIP checksum or expanded size mismatch: '+entry.name);
   }catch(error){if(error.message.startsWith('Project import:'))throw error;fail('Cannot safely decompress '+entry.name+'.');}
   finally{compressed?.destroy();inflate?.destroy();}
   digests.set(entry.name,{bytes:size,sha256:digest.digest('hex')});if(keep)retained.set(entry.name,Buffer.concat(chunks,size));
  }
  const digest=createHash('sha256');for await(const chunk of createReadStream(filename,{start:0,highWaterMark:65536}))digest.update(chunk);
  const after=await file.stat(),namedAfter=await statFile(filename);if([after,namedAfter].some(value=>value.size!==stat.size||value.mtimeMs!==stat.mtimeMs||value.ino!==stat.ino||value.dev!==stat.dev))fail('The uploaded ZIP changed during inspection.');
  return finishInspection({retained,digests,archiveBytes:stat.size,total,packageHash:digest.digest('hex')});
 }finally{await file.close();}
}
export function restoreProjectPackage(inspected,{newBookId=randomUUID(),now=new Date().toISOString()}={}){
 if(!inspected?.book||!(inspected.assets instanceof Map)||!uuid.test(newBookId)||newBookId===inspected.sourceBookId)fail('Restoration requires a new book ID.');
 const book=structuredClone(inspected.book),names=new Map([...inspected.assets.keys()].map(name=>[name,newBookId+'-'+randomUUID()+'.png']));
 const remap=record=>{if(!record)return record;const moved=remapAssetDependencyStamp(record,names);if(moved.dependencyStamp)record.dependencyStamp=moved.dependencyStamp;else delete record.dependencyStamp;for(const key of ['file','reference','derivedFrom','styleReference'])if(record[key])record[key]=names.get(record[key]);record.url='/assets/'+record.file;return record;};
 remap(book.styleReference);remap(book.characterSheet);book.characterHistory=(book.characterHistory||[]).map(remap);for(const scene of book.scenes){remap(scene.image);scene.imageHistory=(scene.imageHistory||[]).map(remap);}
 book.id=newBookId;book.revision=1;book.createdAt=now;book.updatedAt=now;book.checks={editorial:false,tradition:false,rights:false,metadata:false};delete book.deletedAt;delete book.productionSteps;delete book.preflight;delete book.proofRecords;
 book.importedFrom={bookId:inspected.sourceBookId,revision:inspected.book.revision,packageHash:inspected.packageHash,importedAt:now};
 book.history.push({at:now,action:'Imported as a new editable project; human review marks reset.'});
 return {book,assets:new Map([...inspected.assets].map(([name,bytes])=>[names.get(name),bytes])),summary:{...inspected.summary,bookId:newBookId,revision:1},importedContexts:structuredClone(inspected.importedContexts||[])};
}
