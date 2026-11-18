import {randomUUID} from 'node:crypto';

export const RIGHTS_BASES=Object.freeze(['own-work','licensed','public-domain','permission','needs-review']);
const assetPattern=/^[a-z0-9-]+\.png$/;
function fail(message,status=400){throw Object.assign(new Error(message),{status});}
function text(value,label,min,max){if(typeof value!=='string'||value.trim().length<min||value.length>max)fail(`Use ${min}–${max} characters for ${label}.`);return value.trim();}
export function validateRightsInput(input){
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Supply an asset-rights record.');
 if(typeof input.assetId!=='string'||input.assetId.length>200||!assetPattern.test(input.assetId))fail('Choose an artwork asset from this book.');
 if(!RIGHTS_BASES.includes(input.basis))fail('Choose an explicit recorded rights basis.');
 const creator=text(input.creator??'','creator',0,240),source=text(input.source??'','source',0,2000),note=text(input.note,'rights note',1,4000),recordedBy=text(input.recordedBy,'recorded by',2,120);
 let licenseUrl=text(input.licenseUrl??'','license URL',0,2000);
 if(licenseUrl){let url;try{url=new URL(licenseUrl);}catch{fail('Use an HTTP or HTTPS licence/source URL.');}if(!['https:','http:'].includes(url.protocol)||url.username||url.password)fail('Use an HTTP or HTTPS licence/source URL without credentials.');licenseUrl=url.href;}
 return {assetId:input.assetId,basis:input.basis,creator,source,licenseUrl,note,recordedBy};
}
export function rightsAssets(book){
 const assets=new Map();
 function add(record,label,active=false){
  if(!record?.file)return;
  if(!assetPattern.test(record.file)||record.file.length>200)fail('A book artwork identifier is invalid.');
  const previous=assets.get(record.file),entry=previous||{assetId:record.file,label,roles:[],active:false,url:'/assets/'+record.file,model:typeof record.model==='string'?record.model:'Not recorded',width:record.width??null,height:record.height??null};
  if(!entry.roles.includes(label))entry.roles.push(label);entry.active||=active;if(active)entry.label=label;assets.set(record.file,entry);
 }
 add(book.styleReference,'Visual style reference',Boolean(book.referenceStyle));add(book.characterSheet,'Current character reference',true);
 for(const [i,record] of (book.characterHistory||[]).entries())add(record,'Character reference history '+(i+1));
 for(const scene of book.scenes||[]){add(scene.image,'Scene '+scene.index+' · current artwork',true);for(const [i,record] of (scene.imageHistory||[]).entries())add(record,'Scene '+scene.index+' · history '+(i+1));}
 // Older packages may retain a linked original without a full image-history row.
 const records=[book.styleReference,book.characterSheet,...(book.characterHistory||[]),...(book.scenes||[]).flatMap(scene=>[scene.image,...(scene.imageHistory||[])])].filter(Boolean);
 for(const record of records)for(const field of ['reference','derivedFrom','styleReference'])if(record[field]&&!assets.has(record[field]))add({file:record[field]},field==='reference'?'Linked character reference':'Linked source artwork');
 return [...assets.values()].sort((a,b)=>Number(b.active)-Number(a.active)||a.label.localeCompare(b.label));
}
function savedRecord(record){
 if(!record||typeof record.id!=='string'||record.id.length>80||typeof record.bookId!=='string'||!Number.isInteger(record.revision)||record.revision<1||typeof record.at!=='string'||record.at.length>100)fail('A saved rights record is invalid.');
 return {...record,...validateRightsInput(record)};
}
export function createRightsRecord(book,input,records=[]){
 const fields=validateRightsInput(input);
 if(!Number.isInteger(input.expectedRevision)||input.expectedRevision!==book.revision)fail('The book changed. Save or reopen it before recording asset rights.',409);
 const asset=rightsAssets(book).find(item=>item.assetId===fields.assetId);if(!asset)fail('That artwork is not part of this saved book.');
 if(!Array.isArray(records)||records.length>=2000)fail('The book rights register has reached its 2,000-record limit.');
 const previous=[...records].reverse().find(record=>record.bookId===book.id&&record.assetId===fields.assetId);
 if((input.expectedRecordId??null)!==(previous?.id??null))fail('The asset rights record changed. Refresh the register before adding your update.',409);
 return {id:randomUUID(),bookId:book.id,revision:book.revision,at:new Date().toISOString(),assetLabel:asset.label,assetModel:asset.model,supersedes:previous?.id??null,...fields};
}
export function summarizeRightsRecords(book,records=[]){
 if(!Array.isArray(records)||records.length>2000)fail('The asset rights register is invalid.');
 const inventory=rightsAssets(book),byAsset=new Map(inventory.map(asset=>[asset.assetId,asset])),latest=new Map();
 const history=records.map(savedRecord).reverse().map(record=>{const asset=byAsset.get(record.assetId),isLatest=record.bookId===book.id&&!latest.has(record.assetId);if(isLatest)latest.set(record.assetId,record);return {...record,latest:isLatest,assetPresent:record.bookId===book.id&&Boolean(asset),activeAsset:record.bookId===book.id&&Boolean(asset?.active)};});
 const rightsInventory=inventory.map(asset=>({...asset,latestRecord:latest.get(asset.assetId)||null}));
 return {rightsAssets:rightsInventory,rightsRecords:history,unrecordedActiveAssets:rightsInventory.filter(asset=>asset.active&&!asset.latestRecord).length};
}
export function historicalRightsRecords(records=[],sourceBookId){
 if(!Array.isArray(records)||records.length>2000)fail('Historical asset-rights records are invalid.');
 return records.map(record=>{const valid=savedRecord(record);return {id:valid.id,bookId:sourceBookId,revision:valid.revision,at:valid.at,...validateRightsInput(valid),assetLabel:text(valid.assetLabel||valid.assetId,'asset label',1,500),assetModel:text(valid.assetModel||'Not recorded','asset model',1,240),supersedes:typeof valid.supersedes==='string'?text(valid.supersedes,'prior record ID',1,80):null,current:false,latest:false,activeAsset:false,assetPresent:false,trusted:false};});
}
