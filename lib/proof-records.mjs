import {createHash,randomUUID} from 'node:crypto';
import {physicalPages} from '../public/page-model.js';
import {summarizeRightsRecords,historicalRightsRecords} from './rights-records.mjs';

export const PROOF_CATEGORIES=Object.freeze(['editorial','tradition','rights','metadata','physical-proof']);
export const PROOF_DECISIONS=Object.freeze(['approved','changes_requested','rejected']);
const sha=/^[a-f0-9]{64}$/i;
const operational=new Set(['id','revision','createdAt','updatedAt','history','checks','preflight','productionSteps','generation','proofRecords','reviewContext']);
function ordered(value){
 if(Array.isArray(value))return value.map(ordered);
 if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().filter(key=>value[key]!==undefined).map(key=>[key,ordered(value[key])]));
 return value;
}
export function bookContentHash(book){
 const content=Object.fromEntries(Object.entries(book).filter(([key])=>!operational.has(key)));
 return createHash('sha256').update(JSON.stringify(ordered(content))).digest('hex');
}
function fail(message,status=400){const error=new Error(message);error.status=status;throw error;}
export function validateProofInput(input){
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Supply a review record.');
 const text=(key,min,max)=>{if(typeof input[key]!=='string'||input[key].trim().length<min||input[key].length>max)fail(`Use ${min}–${max} characters for ${key}.`);return input[key].trim();};
 const reviewer=text('reviewer',2,120),note=text('note',1,4000);
 if(!PROOF_CATEGORIES.includes(input.category))fail('Choose a supported review category.');
 if(!PROOF_DECISIONS.includes(input.decision))fail('Choose an explicit review decision.');
 const releaseHash=input.releaseHash??'';
 if(typeof releaseHash!=='string'||(releaseHash.trim()&&!sha.test(releaseHash.trim())))fail('The optional release hash must be a SHA-256 digest of 64 hexadecimal characters.');
 return {reviewer,category:input.category,decision:input.decision,note,...(releaseHash.trim()?{releaseHash:releaseHash.trim().toLowerCase()}:{})};
}
export function createProofRecord(book,input){
 const fields=validateProofInput(input);
 if(!Number.isInteger(input.expectedRevision)||input.expectedRevision!==book.revision)fail('The book changed. Save or reopen the current revision before recording a review.',409);
 return {id:randomUUID(),bookId:book.id,revision:book.revision,contentHash:bookContentHash(book),at:new Date().toISOString(),...fields};
}
export function summarizeProofRecords(book,records=[],issues=[],importedContexts=[],rightsRecords=[]){
 if(!Array.isArray(records)||records.length>1000)fail('The review record store is invalid.');
 const contentHash=bookContentHash(book);
 const history=records.map(record=>{
  if(!record||typeof record.id!=='string'||typeof record.at!=='string'||!Number.isInteger(record.revision)||!sha.test(record.contentHash||''))fail('A saved review record is invalid.');
  validateProofInput(record);
  return {...record,current:record.bookId===book.id&&record.revision===book.revision&&record.contentHash===contentHash};
 }).reverse();
 const categories=PROOF_CATEGORIES.map(category=>{const record=history.find(item=>item.current&&item.category===category);return {category,currentDecision:record?.decision??null,reviewer:record?.reviewer??null,recordId:record?.id??null,at:record?.at??null};});
 const issueHistory=summarizeIssues(book,issues);
 return {bookId:book.id,revision:book.revision,contentHash,records:history,categories,currentApproved:categories.filter(item=>item.currentDecision==='approved').map(item=>item.category),staleCount:history.filter(item=>!item.current).length,pages:proofPages(book),issues:issueHistory,openCurrentIssues:issueHistory.filter(item=>item.current&&item.status==='open').length,importedContexts,...summarizeRightsRecords(book,rightsRecords)};
}

export const ISSUE_SEVERITIES=Object.freeze(['blocker','major','minor']);
export function proofPages(book){return physicalPages(book).map(page=>({id:page.id,number:page.number,label:page.scene?`Scene ${page.scene.index} · ${page.side==='text'?'text':'art'}`:page.blank?'Blank reverse':page.title}));}
function issueText(value,label,min,max){if(typeof value!=='string'||value.trim().length<min||value.length>max)fail(`Use ${min}–${max} characters for ${label}.`);return value.trim();}
function issueAnchor(book,pageId){const page=proofPages(book).find(item=>item.id===pageId);if(!page)fail('Choose a physical page from the current book.');return {revision:book.revision,contentHash:bookContentHash(book),pageId:page.id,pageNumber:page.number,pageLabel:page.label,layout:book.layout};}
function issueRevision(book,input){if(!Number.isInteger(input?.expectedRevision)||input.expectedRevision!==book.revision)fail('The book changed. Save or reopen it before recording an issue action.',409);}
export function createProofIssue(book,input){
 issueRevision(book,input);const reviewer=issueText(input.reviewer,'reviewer',2,120),note=issueText(input.note,'issue note',1,4000);
 if(!PROOF_CATEGORIES.includes(input.category)||!ISSUE_SEVERITIES.includes(input.severity))fail('Choose a supported issue category and severity.');
 const anchor=issueAnchor(book,input.pageId),at=new Date().toISOString();
 return {id:randomUUID(),bookId:book.id,...anchor,reviewer,note,category:input.category,severity:input.severity,status:'open',version:1,createdAt:at,updatedAt:at,history:[{id:randomUUID(),action:'opened',at,reviewer,note,...anchor}]};
}
export function updateProofIssue(book,issue,input){
 issueRevision(book,input);if(issue.bookId!==book.id||input.expectedIssueVersion!==issue.version)fail('This issue changed. Refresh its history before continuing.',409);
 const reviewer=issueText(input.reviewer,'reviewer',2,120),note=issueText(input.note,'action note',1,4000);
 if(!['open','resolved'].includes(input.status))fail('Choose resolve or reopen.');
 if((issue.history||[]).length>=200)fail('This issue has reached its 200-action history limit.');
 const current=issue.revision===book.revision&&issue.contentHash===bookContentHash(book);
 if(input.status===issue.status&&(input.status==='resolved'||current))fail('That issue already has this status. Refresh before continuing.',409);
 const anchor=input.status==='open'?issueAnchor(book,input.pageId):{revision:book.revision,contentHash:bookContentHash(book)},at=new Date().toISOString();
 const updated={...structuredClone(issue),...(input.status==='open'?anchor:{}),status:input.status,version:issue.version+1,updatedAt:at};
 updated.history.push({id:randomUUID(),action:input.status==='open'?'reopened':'resolved',at,reviewer,note,...anchor});return updated;
}
export function summarizeIssues(book,issues=[]){
 if(!Array.isArray(issues)||issues.length>1000)fail('The page-issue store is invalid.');const contentHash=bookContentHash(book);
 return issues.map(issue=>{if(!issue||typeof issue.id!=='string'||!Number.isInteger(issue.version)||!Array.isArray(issue.history)||!['open','resolved'].includes(issue.status))fail('A saved page issue is invalid.');return {...issue,current:issue.bookId===book.id&&issue.revision===book.revision&&issue.contentHash===contentHash};}).reverse();
}

export function historicalReviewContexts(context,packageHash){
 if(!context||context.version!==1||!Array.isArray(context.records)||!Array.isArray(context.issues)||!Array.isArray(context.importedContexts||[])||(context.importedContexts||[]).length>49)fail('The portable review context is invalid.');
 const sources=[context,...(context.importedContexts||[])];let total=0;
 const revision=value=>{if(!Number.isInteger(value)||value<1)fail('Historical review revision is invalid.');return value;};
 const anchor=value=>({revision:revision(value.revision),contentHash:sha.test(value.contentHash||'')?value.contentHash.toLowerCase():fail('Historical content hash is invalid.')});
 return sources.map(source=>{
  if(typeof source.bookId!=='string'||!/^[a-f0-9-]{36}$/i.test(source.bookId)||!Array.isArray(source.records)||!Array.isArray(source.issues)||source.records.length>1000||source.issues.length>1000)fail('Historical review source is invalid.');
  const rightsRecords=historicalRightsRecords(source.rightsRecords||[],source.bookId);
  total+=source.records.length+source.issues.length+rightsRecords.length;if(total>5000)fail('Portable context exceeds 5,000 historical review, issue and rights records.');
  const records=source.records.map(record=>({id:issueText(record.id,'record ID',1,80),bookId:source.bookId,...anchor(record),at:issueText(record.at,'review date',1,100),...validateProofInput(record),current:false,trusted:false}));
  const issues=source.issues.map(issue=>{
   if(!PROOF_CATEGORIES.includes(issue.category)||!ISSUE_SEVERITIES.includes(issue.severity)||!['open','resolved'].includes(issue.status)||!Array.isArray(issue.history)||issue.history.length>200||!Number.isInteger(issue.pageNumber)||issue.pageNumber<1||issue.pageNumber>32)fail('Historical page issue is invalid.');
   return {id:issueText(issue.id,'issue ID',1,80),bookId:source.bookId,...anchor(issue),pageId:issueText(issue.pageId,'page ID',1,100),pageNumber:issue.pageNumber,pageLabel:issueText(issue.pageLabel,'page label',1,500),category:issue.category,severity:issue.severity,status:issue.status,reviewer:issueText(issue.reviewer,'reviewer',2,120),note:issueText(issue.note,'issue note',1,4000),history:issue.history.map(event=>{if(!['opened','reopened','resolved'].includes(event.action))fail('Historical issue action is invalid.');return {id:issueText(event.id,'action ID',1,80),action:event.action,at:issueText(event.at,'action date',1,100),reviewer:issueText(event.reviewer,'reviewer',2,120),note:issueText(event.note,'action note',1,4000),...anchor(event),...(event.pageId?{pageId:issueText(event.pageId,'page ID',1,100),pageNumber:event.pageNumber,pageLabel:issueText(event.pageLabel,'page label',1,500)}:{})};}),current:false,trusted:false};
  });
  return {bookId:source.bookId,revision:revision(source.revision),contentHash:sha.test(source.contentHash||'')?source.contentHash:null,packageHash:source===context?packageHash:sha.test(source.packageHash||'')?source.packageHash:null,records,issues,rightsRecords,trusted:false};
 }).filter(source=>source.records.length||source.issues.length||source.rightsRecords.length);
}
