import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options} from './core.mjs';
import {proofPages,createProofIssue,updateProofIssue,summarizeProofRecords,historicalReviewContexts,createProofRecord} from './proof-records.mjs';
import {reviewPackage,reviewSheet} from '../public/review-package.js';
import {exportIssues} from '../public/cloud-export.js';
import {issuePanel} from '../public/proof-issues.js';
function book(layout='facing'){return makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout}));}
const input={expectedRevision:1,pageId:'scene-1-text',reviewer:'Page Reviewer',note:'Check this page before printing.',category:'editorial',severity:'blocker'};
test('issues can target every physical page, including supplements and intentionally blank reverses',()=>{
 for(const layout of ['facing','overlay','single']){const b=book(layout),pages=proofPages(b);assert.equal(pages.length,b.format.pages);for(const page of pages){const issue=createProofIssue(b,{...input,pageId:page.id});assert.equal(issue.pageNumber,page.number);assert.equal(issue.pageLabel,page.label);assert.equal(issue.status,'open');assert.equal(issue.history[0].action,'opened');}}
 assert.throws(()=>createProofIssue(book(),{...input,pageId:'nonexistent'}),/physical page/);
});
test('content and layout changes stale anchors, while named resolution and reopening preserve the action trail',()=>{
 const b=book(),issue=createProofIssue(b,input),changed={...b,revision:2,layout:'overlay',format:{...b.format,pages:24}};let summary=summarizeProofRecords(changed,[],[issue]);assert.equal(summary.issues[0].current,false);assert.equal(summary.issues[0].status,'open');
 const resolved=updateProofIssue(changed,issue,{expectedRevision:2,expectedIssueVersion:1,status:'resolved',reviewer:'Proof Editor',note:'Inspected the corrected art and source.'});assert.equal(resolved.revision,1);assert.equal(resolved.history[1].revision,2);assert.equal(resolved.status,'resolved');
 const reopened=updateProofIssue(changed,resolved,{expectedRevision:2,expectedIssueVersion:2,status:'open',pageId:'scene-1-art',reviewer:'Proof Editor',note:'Recheck the new text overlay.'});summary=summarizeProofRecords(changed,[],[reopened]);assert.equal(summary.issues[0].current,true);assert.equal(reopened.pageNumber,4);assert.equal(reopened.revision,2);assert.deepEqual(reopened.history.map(event=>event.action),['opened','resolved','reopened']);assert.equal(reopened.history[0].pageId,'scene-1-text');assert.deepEqual(summary.currentApproved,[]);
 assert.throws(()=>updateProofIssue(changed,reopened,{expectedRevision:2,expectedIssueVersion:1,status:'resolved',reviewer:'Proof Editor',note:'Race.'}),error=>error.status===409);
});
test('unresolved local blockers still block printing after an edit; imported context never becomes a blocker or approval',()=>{
 const b=book(),issue=createProofIssue(b,input),changed={...b,revision:2};changed.reviewContext=summarizeProofRecords(changed,[],[issue]);assert.ok(exportIssues(changed,proofPages(changed)).some(message=>message.includes('Unresolved blocker')&&message.includes('anchor changed')));
 const record=createProofRecord(b,{expectedRevision:1,reviewer:'Original Reviewer',category:'rights',decision:'approved',note:'Original decision.'}),context=reviewPackage(b,summarizeProofRecords(b,[record],[issue])),historical=historicalReviewContexts(context,'a'.repeat(64));
 assert.equal(historical[0].records[0].current,false);assert.equal(historical[0].issues[0].trusted,false);
 const restored=book();restored.reviewContext=summarizeProofRecords(restored,[],[],historical);assert.deepEqual(restored.reviewContext.currentApproved,[]);assert.equal(restored.reviewContext.openCurrentIssues,0);assert.ok(!exportIssues(restored,proofPages(restored)).some(message=>message.includes('Unresolved blocker')));
 const sheet=reviewSheet(reviewPackage(restored,restored.reviewContext));assert.match(sheet,/IMPORTED HISTORICAL CONTEXT — UNTRUSTED/);assert.match(sheet,/Original Reviewer/);assert.match(sheet,/Check this page/);
});
test('issue display escapes notes and labels a changed anchor without hiding unresolved history',()=>{
 const b=book(),issue=createProofIssue(b,{...input,note:'<script>alert(1)</script>'}),changed={...b,revision:2},summary=summarizeProofRecords(changed,[],[issue]);
 const html=issuePanel(summary,{pageId:'',reviewer:'',category:'editorial',severity:'minor',note:''},false);assert.match(html,/Page anchor changed/);assert.match(html,/Resolve this historical issue/);assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));assert.ok(!html.includes('<script>'));
});
