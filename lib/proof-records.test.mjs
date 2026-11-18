import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options} from './core.mjs';
import {bookContentHash,createProofRecord,summarizeProofRecords,validateProofInput,PROOF_CATEGORIES} from './proof-records.mjs';
function fixture(){return makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'facing'}));}
const input={reviewer:'Test Reviewer',category:'editorial',decision:'approved',note:'Read each scene aloud and checked transitions.',expectedRevision:1};

test('named review records bind exact revision and canonical content without mutating or approving the book',()=>{
 const book=fixture(),before=JSON.stringify(book),record=createProofRecord(book,input),summary=summarizeProofRecords(book,[record]);
 assert.equal(record.revision,1);assert.equal(record.contentHash,bookContentHash(book));assert.equal(record.bookId,book.id);assert.equal(record.reviewer,input.reviewer);
 assert.equal(summary.records[0].current,true);assert.deepEqual(summary.currentApproved,['editorial']);assert.equal(JSON.stringify(book),before);assert.ok(Object.values(book.checks).every(value=>!value));
});

test('revision or content changes make historical approvals stale, including edits without a revision increment',()=>{
 const book=fixture(),record=createProofRecord(book,input),revision=structuredClone(book);revision.revision++;
 assert.equal(summarizeProofRecords(revision,[record]).records[0].current,false);
 for(const change of [b=>{b.scenes[0].text+=' Changed';},b=>{b.scenes[0].design.layers[0].x++;},b=>{b.metadata.author='New author';},b=>{b.characterGuide+=' Revised';}]){
  const edited=structuredClone(book);change(edited);const summary=summarizeProofRecords(edited,[record]);assert.equal(summary.staleCount,1);assert.deepEqual(summary.currentApproved,[]);
 }
 const another=fixture();assert.equal(summarizeProofRecords(another,[record]).records[0].current,false);
});

test('canonical hash ignores key order and operational metadata while the latest category decision controls current status',()=>{
 const book=fixture(),reordered=Object.fromEntries(Object.entries(book).reverse());reordered.history=[{at:'later',action:'Opened'}];reordered.checks={editorial:true};
 assert.equal(bookContentHash(book),bookContentHash(reordered));
 const approved=createProofRecord(book,input),changes=createProofRecord(book,{...input,decision:'changes_requested',note:'Please shorten scene seven.'}),summary=summarizeProofRecords(book,[approved,changes]);
 assert.deepEqual(summary.currentApproved,[]);assert.equal(summary.categories.find(x=>x.category==='editorial').currentDecision,'changes_requested');assert.equal(summary.records[0].id,changes.id);
});

test('reviewer, category, explicit decision, note, release digest and expected revision are validated',()=>{
 const book=fixture();for(const change of [{reviewer:''},{category:'all'},{decision:''},{note:''},{releaseHash:'not-a-hash'}])assert.throws(()=>createProofRecord(book,{...input,...change}));
 assert.throws(()=>createProofRecord(book,{...input,expectedRevision:0}),error=>error.status===409);
 const releaseHash='A'.repeat(64),record=createProofRecord(book,{...input,category:'physical-proof',releaseHash});assert.equal(record.releaseHash,'a'.repeat(64));
 assert.deepEqual(PROOF_CATEGORIES,['editorial','tradition','rights','metadata','physical-proof']);assert.equal(validateProofInput({...input,reviewer:'  Named Reviewer  '}).reviewer,'Named Reviewer');
});
