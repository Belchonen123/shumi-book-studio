import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
const fragment=source.slice(source.indexOf('const creationDrafts='),source.indexOf('function studio()'));
test('stage navigation uses the exact remembered creation and stops matching after a changed brief',async()=>{
 let reads=0;const jobs=[{id:'unrelated-job',bookId:'unrelated-book'},{id:'created-job',bookId:'created-book'}],context=vm.createContext({selected:'tanakh-ruth',jobDesk:{jobs,async refresh(){reads++;}}});
 vm.runInContext(fragment+';globalThis.inspect={creationDrafts,creationBriefSignature,rememberCreationContext,creationNavigationContext};',context);const ui=context.inspect,brief={title:'My Ruth story',storyDirection:'Warm and concrete',age:'3-5',format:{trim:[6,9]}};
 ui.creationDrafts.set('tanakh-ruth',brief);assert.equal((await ui.creationNavigationContext()).valid,false);assert.equal(reads,0,'no lookup of an unrelated recent book');
 ui.rememberCreationContext('tanakh-ruth','created-book','created-job');let navigation=await ui.creationNavigationContext();assert.equal(navigation.valid,true);assert.equal(navigation.bookId,'created-book');assert.equal(navigation.job.id,'created-job');assert.equal(reads,1);
 ui.creationDrafts.set('tanakh-ruth',{...brief,settingsOpen:true,advancedOpen:true,customCap:true,'format-width':'6'});assert.equal((await ui.creationNavigationContext()).valid,true,'opening controls preserves the created context');
 ui.creationDrafts.set('tanakh-ruth',{...brief,storyDirection:'A different voice'});navigation=await ui.creationNavigationContext();assert.equal(navigation.valid,false);assert.equal(navigation.bookId,null);assert.equal(navigation.jobId,null);
 context.selected='christian-ruth';assert.equal((await ui.creationNavigationContext()).valid,false,'a different collection never inherits the previous book');
});
