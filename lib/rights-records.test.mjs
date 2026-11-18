import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options} from './core.mjs';
import {createRightsRecord,rightsAssets,summarizeRightsRecords,validateRightsInput} from './rights-records.mjs';
import {summarizeProofRecords,historicalReviewContexts} from './proof-records.mjs';
import {reviewPackage,reviewSheet} from '../public/review-package.js';
import {rightsPanel} from '../public/rights-ui.js';
import {exportIssues} from '../public/cloud-export.js';
import {physicalPages} from '../public/page-model.js';
function book(){const b=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'facing'}));b.characterSheet={file:'reference.png',width:1,height:1,model:'user-upload'};b.characterHistory=[{file:'old-reference.png',width:1,height:1,model:'gpt-image-2'}];b.scenes[0].image={file:'scene.png',width:1,height:1,reference:'reference.png',derivedFrom:'linked-original.png',model:'gpt-image-2'};b.scenes[0].imageHistory=[{file:'old-scene.png',width:1,height:1,reference:'old-reference.png'}];return b;}
const fields={assetId:'reference.png',basis:'licensed',creator:'Fixture Creator',source:'Fixture agreement',licenseUrl:'https://example.test/license',note:'The publisher must review the terms for this edition.',recordedBy:'Fixture Publisher',expectedRevision:1,expectedRecordId:null};
test('rights inventory includes current, historical and linked original artwork with exact identity',()=>{
 const assets=rightsAssets(book());assert.deepEqual(new Set(assets.map(asset=>asset.assetId)),new Set(['reference.png','old-reference.png','scene.png','old-scene.png','linked-original.png']));assert.equal(assets.filter(asset=>asset.active).length,2);assert.ok(assets.every(asset=>asset.url==='/assets/'+asset.assetId));
});
test('rights updates append new statements, guard stale versions and follow only the same exact asset',()=>{
 const b=book(),before=JSON.stringify(b),first=createRightsRecord(b,fields),second=createRightsRecord(b,{...fields,expectedRecordId:first.id,basis:'needs-review',note:'Permission needs clarification.'},[first]);
 assert.equal(second.supersedes,first.id);assert.equal(first.basis,'licensed');assert.throws(()=>createRightsRecord(b,fields,[first]),error=>error.status===409);assert.throws(()=>createRightsRecord(b,{...fields,expectedRevision:2}),error=>error.status===409);assert.equal(JSON.stringify(b),before);
 const later={...b,revision:2},summary=summarizeRightsRecords(later,[first,second]);assert.equal(summary.rightsAssets.find(asset=>asset.assetId==='reference.png').latestRecord.id,second.id);assert.equal(summary.rightsRecords[0].activeAsset,true);
 later.characterHistory=[...b.characterHistory,b.characterSheet];later.characterSheet={...b.characterSheet,file:'replacement.png'};const replacement=summarizeRightsRecords(later,[first,second]);assert.equal(replacement.rightsAssets.find(asset=>asset.assetId==='replacement.png').latestRecord,null);assert.equal(replacement.rightsRecords[0].activeAsset,false);
});
test('rights inputs reject foreign assets, absent names, invalid bases and executable or credential-bearing URLs',()=>{
 const b=book();for(const change of [{assetId:'../secret.png'},{assetId:'not-in-book.png'},{recordedBy:''},{note:''},{basis:'approved'},{licenseUrl:'javascript:alert(1)'},{licenseUrl:'https://user:secret@example.test/'},{licenseUrl:'file:///secret'}])assert.throws(()=>createRightsRecord(b,{...fields,...change}));
 assert.equal(validateRightsInput({...fields,basis:'needs-review',creator:'',source:'',licenseUrl:''}).basis,'needs-review');
});
test('rights records never approve reviews or create print gates and portable statements import as untrusted context',()=>{
 const b=book(),record=createRightsRecord(b,fields),without=exportIssues(b,physicalPages(b));b.reviewContext=summarizeProofRecords(b,[],[],[],[record]);assert.deepEqual(b.reviewContext.currentApproved,[]);assert.deepEqual(exportIssues(b,physicalPages(b)),without);assert.ok(Object.values(b.checks).every(value=>!value));
 const context=reviewPackage(b),imported=historicalReviewContexts(context,'a'.repeat(64));assert.equal(context.version,1);assert.equal(imported.length,1);assert.equal(imported[0].rightsRecords[0].trusted,false);assert.equal(imported[0].rightsRecords[0].activeAsset,false);assert.equal(imported[0].rightsRecords[0].assetId,'reference.png');
 const empty=reviewPackage(b,{importedContexts:imported}),sheet=reviewSheet(empty);assert.match(sheet,/Historical rights statement: reference.png/);assert.match(sheet,/Fixture agreement/);assert.match(sheet,/NOT VERIFIED LICENCES/);
 const legacy={...context};delete legacy.rightsRecords;assert.deepEqual(historicalReviewContexts(legacy,'b'.repeat(64)),[]);
});
test('rights panel explains missing artwork, escapes statements and distinguishes imported untrusted records',()=>{
 const empty=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'facing'})),draft={assetId:'',basis:'',creator:'',source:'',licenseUrl:'',note:'',recordedBy:''};assert.match(rightsPanel(summarizeProofRecords(empty),draft,false),/No artwork has been saved yet/);
 const b=book(),record=createRightsRecord(b,{...fields,note:'<script>not executable</script>'}),imported=historicalReviewContexts(reviewPackage(b,summarizeProofRecords(b,[],[],[],[record])),'c'.repeat(64)),summary=summarizeProofRecords(b,[],[],imported,[record]),html=rightsPanel(summary,draft,false);
 assert.ok(html.includes('&lt;script&gt;not executable&lt;/script&gt;'));assert.ok(!html.includes('<script>'));assert.match(html,/historical and untrusted/);assert.match(html,/These describe source asset IDs/);assert.match(html,/data-rights-previous=/);
});
