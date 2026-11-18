import test from 'node:test';
import assert from 'node:assert/strict';
import {mountProof} from '../public/proof-ui.js';
import {makeBook,options} from './core.mjs';
import {createProofRecord,createProofIssue,updateProofIssue,summarizeProofRecords} from './proof-records.mjs';
import {createRightsRecord} from './rights-records.mjs';
function setup(t){
 const prior=globalThis.window;globalThis.window={shumiEnvironment:'local'};t.after(()=>{if(prior===undefined)delete globalThis.window;else globalThis.window=prior;});
 const values={reviewer:'Fixture Reviewer',category:'editorial',decision:'approved',note:'Checked every scene.',releaseHash:''},events=new Map();
 const form={elements:{namedItem:key=>({value:values[key]})},closest:selector=>selector==='[data-proof-form]'?form:null};
 const container={innerHTML:'',querySelector:selector=>selector==='[data-proof-form]'?form:null,contains:node=>node===form,addEventListener:(type,listener)=>events.set(type,listener),removeEventListener:type=>events.delete(type)};
 const book=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'facing'}));
 return {container,form,values,events,book};
}

test('proof submission saves pending book edits before attaching an explicitly chosen review',async t=>{
 const f=setup(t),calls=[],order=[];let current=f.book,records=[];
 const api=async(url,method='GET',input)=>{calls.push({url,method,input});if(method==='POST'){order.push('proof');records.push(createProofRecord(current,input));}return summarizeProofRecords(current,records);};
 const controller=mountProof(f.container,f.book,api,()=>{},()=>{},{beforeWrite:async()=>{order.push('save');current={...f.book,revision:2,title:'Saved revised title'};return current;}});await controller.refresh();
 await f.events.get('submit')({target:f.form,preventDefault(){}});
 assert.deepEqual(order,['save','proof']);const post=calls.find(call=>call.method==='POST');assert.equal(post.input.expectedRevision,2);assert.equal(records[0].revision,2);assert.equal(records[0].decision,'approved');assert.match(f.container.innerHTML,/Saved revision 2/);
 controller.destroy();assert.equal(f.events.size,0);
});

test('failed book save never posts an approval, and hosted mode sends no proof requests',async t=>{
 const f=setup(t),methods=[];
 const controller=mountProof(f.container,f.book,async(url,method='GET')=>{methods.push(method);return summarizeProofRecords(f.book,[]);},()=>{},()=>{},{beforeWrite:async()=>{throw new Error('Fixture save conflict');}});await controller.refresh();await f.events.get('submit')({target:f.form,preventDefault(){}});
 assert.ok(!methods.includes('POST'));assert.match(f.container.innerHTML,/Fixture save conflict/);controller.destroy();
 globalThis.window.shumiEnvironment='sites';let requested=false;mountProof(f.container,f.book,async()=>{requested=true;},()=>{},()=>{});assert.equal(requested,false);assert.match(f.container.innerHTML,/available in the local studio/);
});

test('review history escapes reviewer notes and an abandoned tab does not repaint after a delayed response',async t=>{
 const f=setup(t),record=createProofRecord(f.book,{expectedRevision:1,reviewer:'<script>Reviewer</script>',category:'rights',decision:'changes_requested',note:'<img src=x onerror=alert(1)> & details'}),summary=summarizeProofRecords(f.book,[record]);
 const controller=mountProof(f.container,f.book,async()=>summary,()=>{},()=>{});await controller.refresh();assert.ok(f.container.innerHTML.includes('&lt;script&gt;Reviewer&lt;/script&gt;'));assert.ok(f.container.innerHTML.includes('&lt;img src=x onerror=alert(1)&gt; &amp; details'));assert.ok(!f.container.innerHTML.includes('<script>'));controller.destroy();
 let finish;const waiting=new Promise(resolve=>{finish=resolve;}),delayed=mountProof(f.container,f.book,()=>waiting,()=>{},()=>{});delayed.destroy();f.container.innerHTML='Next tab';finish(summary);await new Promise(resolve=>setTimeout(resolve,0));assert.equal(f.container.innerHTML,'Next tab');
});

test('page issue creation and resolution submit explicit named fields against the saved revision and issue version',async t=>{
 const f=setup(t),calls=[];let current=f.book,issues=[];
 const values={pageId:'scene-1-text',reviewer:'Page Editor',category:'editorial',severity:'major',note:'Clarify this transition.'};
 const issueForm={dataset:{},elements:{namedItem:key=>Object.hasOwn(values,key)?{value:values[key]}:null},closest:selector=>selector.includes('[data-issue-new]')?issueForm:null,hasAttribute:()=>false};
 const originalQuery=f.container.querySelector;f.container.querySelector=selector=>selector==='[data-issue-new]'?issueForm:originalQuery(selector);f.container.contains=node=>node===issueForm||node===f.form;
 const api=async(url,method='GET',input)=>{calls.push({url,method,input});if(method==='POST'){if(url.endsWith('/actions'))issues[0]=updateProofIssue(current,issues[0],input);else issues.push(createProofIssue(current,input));}return summarizeProofRecords(current,[],issues);};
 const controller=mountProof(f.container,f.book,api,()=>{},()=>{},{beforeWrite:async()=>{current={...f.book,revision:2};return current;}});await controller.refresh();await f.events.get('submit')({target:issueForm,preventDefault(){}});
 assert.equal(issues.length,1);assert.equal(issues[0].revision,2);assert.equal(issues[0].note,values.note);assert.equal(calls.find(call=>call.method==='POST').input.expectedRevision,2);
 const actionValues={reviewer:'Second Page Editor',note:'Checked the clarification.',status:'resolved'},actionForm={dataset:{issueAction:issues[0].id,issueVersion:'1'},elements:{namedItem:key=>Object.hasOwn(actionValues,key)?{value:actionValues[key]}:null},closest:selector=>selector.includes('[data-issue-action]')?actionForm:null,hasAttribute:name=>name==='data-issue-action'};
 f.container.contains=node=>node===actionForm||node===issueForm||node===f.form;await f.events.get('submit')({target:actionForm,preventDefault(){}});
 const last=calls.filter(call=>call.method==='POST').at(-1);assert.ok(last.url.endsWith('/issues/'+issues[0].id+'/actions'));assert.equal(last.input.expectedIssueVersion,1);assert.equal(issues[0].status,'resolved');assert.equal(issues[0].history.at(-1).reviewer,'Second Page Editor');controller.destroy();
});

test('rights form saves book edits before appending a named statement with the displayed prior-record guard',async t=>{
 const f=setup(t);f.book.characterSheet={file:'reference.png',width:1,height:1,model:'user-upload'};
 const values={assetId:'reference.png',basis:'needs-review',creator:'Illustrator',source:'Received image',licenseUrl:'',note:'Ask for the permission terms.',recordedBy:'Current Publisher'};
 let current=f.book,records=[createRightsRecord(f.book,{...values,expectedRevision:1})];const calls=[];
 const form={dataset:{rightsPrevious:records[0].id},elements:{namedItem:key=>Object.hasOwn(values,key)?{value:values[key]}:null},closest:selector=>selector==='[data-rights-form]'?form:null};
 const original=f.container.querySelector;f.container.querySelector=selector=>selector==='[data-rights-form]'?form:original(selector);f.container.contains=node=>node===form||node===f.form;
 const controller=mountProof(f.container,f.book,async(url,method='GET',input)=>{if(method==='POST'){calls.push({url,input});records.push(createRightsRecord(current,input,records));}return summarizeProofRecords(current,[],[],[],records);},()=>{},()=>{},{beforeWrite:async()=>{current={...f.book,revision:2};return current;}});await controller.refresh();await f.events.get('submit')({target:form,preventDefault(){}});
 assert.equal(calls.length,1);assert.ok(calls[0].url.endsWith('/rights'));assert.equal(calls[0].input.expectedRevision,2);assert.equal(calls[0].input.expectedRecordId,records[0].id);assert.equal(records[1].recordedBy,'Current Publisher');assert.equal(records[1].supersedes,records[0].id);assert.ok(Object.values(current.checks).every(value=>!value));controller.destroy();
});
