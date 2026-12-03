import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options} from './core.mjs';
import {editableDraft,planDraftRecovery,recoverDraft,createDraftProtection,createIndexedDraftStore,chooseDraftRecovery} from '../public/draft-recovery.js';
const fixture=()=>makeBook(options({storyId:'tanakh-ruth',mode:'outline',age:'3-5',style:'Soft watercolor'}));
function record(base,changed){return {version:1,id:base.id+':tab-a',token:'token-a',bookId:base.id,baseRevision:base.revision,base:editableDraft(base),draft:editableDraft(changed),savedAt:'2026-11-18T15:00:00.000Z'};}
function storage(){const rows=new Map(),acknowledgments=new Map();return {rows,acknowledgments,async listAcknowledgments(id){return [...acknowledgments.values()].filter(row=>row.bookId===id).map(row=>structuredClone(row));},async acknowledge(receipt){const key=JSON.stringify([receipt.id,receipt.token]);if(!acknowledgments.has(key))acknowledgments.set(key,structuredClone(receipt));return structuredClone(acknowledgments.get(key));},async list(id){return [...rows.values()].filter(row=>row.bookId===id).map(row=>structuredClone(row));},async put(row){rows.set(row.id,structuredClone(row));},async removeIf(id,token){if(rows.get(id)?.token!==token)return false;rows.delete(id);return true;}};}
function clock(){let id=0;const pending=new Map();return {setTimer(fn){pending.set(++id,fn);return id;},clearTimer(key){pending.delete(key);},async tick(){const tasks=[...pending.values()];pending.clear();for(const fn of tasks)await fn();await new Promise(resolve=>setImmediate(resolve));},get pending(){return pending.size;}};}

test('draft projection contains editable manuscript, direction, layers, custom pages and cover without proposals, assets or approvals',()=>{
 const book=fixture();book.suggestionDraft={text:'Never accepted'};book.characterSheet={file:'cast.png',secret:'not draft content'};book.checks.editorial=true;book.coverDesign={example:'local cover'};book.pageSequence=[{id:'independent',source:'custom',design:{layers:[],image:{}}}];
 const draft=editableDraft(book);assert.deepEqual(draft.edition.coverDesign,book.coverDesign);assert.deepEqual(draft.edition.pageSequence,book.pageSequence);assert.equal(draft.manuscript.scenes.length,12);assert.equal(draft.edition.designs[0].layers[0].text,undefined);assert.doesNotMatch(JSON.stringify(draft),/Never accepted|not draft content|"checks"/);
});

test('same-revision recovery restores edits only after invocation while preserving live assets, identity and revision',()=>{
 const base=fixture(),changed=structuredClone(base);changed.scenes[0].text='My recovered story.';changed.scenes[0].design.layers[0].text=changed.scenes[0].text;changed.coverDesign={example:'edited cover'};changed.title='My local title';const r=record(base,changed),before=JSON.stringify(base),current=structuredClone(base);current.scenes[0].image={file:'current-art.png'};current.characterSheet={file:'current-cast.png'};current.styleReference={file:'current-style.png'};current.checks.editorial=true;
 const plan=planDraftRecovery(current,r);assert.equal(plan.conflicts.length,0);assert.equal(plan.changes.length,3);const recovered=recoverDraft(current,r);assert.equal(JSON.stringify(base),before);assert.equal(recovered.title,'My local title');assert.equal(recovered.scenes[0].text,'My recovered story.');assert.equal(recovered.scenes[0].design.layers[0].text,'My recovered story.');assert.equal(recovered.scenes[0].image.file,'current-art.png');assert.equal(recovered.styleReference.file,'current-style.png');assert.equal(recovered.characterSheet.file,'current-cast.png');assert.equal(recovered.revision,current.revision);assert.equal(recovered.id,current.id);assert.equal(recovered.checks.editorial,false);
});

test('newer server revisions require explicit conflict choices and retain unrelated saved changes',()=>{
 const base=fixture(),local=structuredClone(base);local.scenes[1].text='Local words.';local.coverDesign={version:'local design'};const r=record(base,local),server=structuredClone(base);server.revision=9;server.scenes[1].text='Newer saved words.';server.metadata.author='Saved author';
 const plan=planDraftRecovery(server,r);assert.equal(plan.changedRevision,true);assert.deepEqual(plan.conflicts.map(row=>row.key),['manuscript']);assert.throws(()=>recoverDraft(server,r),/Choose which version/);
 const keep=recoverDraft(server,r,{manuscript:'server'});assert.equal(keep.scenes[1].text,'Newer saved words.');assert.equal(keep.scenes[1].design.layers[0].text,'Newer saved words.');assert.equal(keep.coverDesign.version,'local design');assert.equal(keep.metadata.author,'Saved author');assert.equal(keep.revision,9);
 const localChoice=recoverDraft(server,r,{manuscript:'local'});assert.equal(localChoice.scenes[1].text,'Local words.');assert.equal(localChoice.metadata.author,'Saved author');
 server.scenes.pop();assert.equal(planDraftRecovery(server,r).compatible,false);assert.throws(()=>recoverDraft(server,r,{manuscript:'local'}),/scene list changed/);
});

test('debounced snapshots capture the final mutation and catch later drag/cover callback changes',async()=>{
 const book=fixture(),store=storage(),timers=clock(),states=[];let dirty=true;
 const protection=createDraftProtection({book,getBook:()=>book,isDirty:()=>dirty,store,onStatus:value=>states.push(value.state),...timers});
 protection.touch();book.scenes[0].text='Final text after history checkpoint.';protection.touch();assert.equal(timers.pending,1);assert.equal(store.rows.size,0);await timers.tick();assert.equal(store.rows.size,1);assert.equal([...store.rows.values()][0].draft.manuscript.scenes[0].text,book.scenes[0].text);
 book.scenes[0].design.image.x=110;book.coverDesign={position:'changed by cover callback'};await timers.tick();assert.equal([...store.rows.values()][0].draft.edition.designs[0].image.x,110);assert.equal([...store.rows.values()][0].draft.edition.coverDesign.position,'changed by cover callback');assert.ok(states.includes('saving')&&states.includes('protected'));dirty=false;await protection.close();assert.equal(timers.pending,0);
});

test('independent tab sessions cannot clear one another or delete a newer record with an older token',async()=>{
 const base=fixture(),a=structuredClone(base),b=structuredClone(base),store=storage(),timersA=clock(),timersB=clock();a.title='Tab A';b.title='Tab B';
 const tabA=createDraftProtection({book:base,getBook:()=>a,store,sessionId:'tab-a',...timersA}),tabB=createDraftProtection({book:base,getBook:()=>b,store,sessionId:'tab-b',...timersB});const ticketA=await tabA.flush(),ticketB=await tabB.flush();assert.equal(store.rows.size,2);await tabA.committed({...a,revision:2},ticketA);assert.equal(store.rows.size,1);assert.equal([...store.rows.values()][0].token,ticketB.token);
 b.title='A newer Tab B draft';const newer=await tabB.flush();assert.notEqual(newer.token,ticketB.token);assert.equal(await tabA.discard(ticketB),false);assert.equal(store.rows.get(newer.id).draft.details.title,b.title);assert.equal(await tabA.discard(newer),true);tabA.stop();tabB.stop();
});

test('a pending write finishes before a successful save clears only its exact snapshot',async()=>{
 const base=fixture(),book=structuredClone(base),rows=storage(),timers=clock();book.title='Unsaved';let release;
 const store={...rows,put:row=>new Promise(resolve=>release=async()=>{await rows.put(row);resolve();})};const protection=createDraftProtection({book:base,getBook:()=>book,store,...timers});const writing=protection.flush();await Promise.resolve();assert.ok(release);await release();const ticket=await writing;await protection.committed({...book,revision:2},ticket);assert.equal(rows.rows.size,0);assert.equal(protection.status.state,'idle');protection.stop();
});

test('quota or unavailable storage preserves the draft in memory and reports unavailable rather than protected',async()=>{
 const book=fixture(),states=[],timers=clock(),store={async list(){throw new Error('blocked');},async put(){throw Object.assign(new Error('quota'),{name:'QuotaExceededError'});},async removeIf(){throw new Error('blocked');}};
 const protection=createDraftProtection({book,getBook:()=>book,store,onStatus:status=>states.push(status.state),...timers});assert.deepEqual(await protection.candidates(),[]);book.title='Still editable';assert.equal(await protection.flush(),null);assert.equal(protection.status.state,'unavailable');assert.equal(book.title,'Still editable');assert.equal(states.includes('protected'),false);protection.stop();
 await assert.rejects(createIndexedDraftStore(null).list(book.id),/unavailable/);
});

test('reopening lists distinct recoverable drafts but ignores a draft already reflected in the saved book',async()=>{
 const base=fixture(),local=structuredClone(base),store=storage();local.title='Recovered earlier';await store.put(record(base,local));const timers=clock(),protection=createDraftProtection({book:base,getBook:()=>base,store,...timers});assert.equal((await protection.candidates()).length,1);protection.stop();const saved={...local,revision:4},reopened=createDraftProtection({book:saved,getBook:()=>saved,store,...timers});assert.equal((await reopened.candidates()).length,0);assert.equal(store.rows.size,1,'another session’s record was not silently deleted');reopened.stop();
});


test('one malformed recovery record cannot hide other valid drafts, and recovery uses the current saved baseline',async()=>{
 const base=fixture(),local=structuredClone(base),store=storage(),timers=clock();local.title='Protected local title';const row=record(base,local);await store.put(row);await store.put({...row,id:'bad-record',draft:{...row.draft,manuscript:{scenes:null}}});let current=base;const protection=createDraftProtection({book:base,getBook:()=>current,store,...timers});assert.equal((await protection.candidates()).length,1);current={...structuredClone(local),revision:2};protection.rebase(current);assert.equal((await protection.candidates()).length,0);assert.equal(store.rows.size,2);protection.stop();
});


test('recovery acknowledges exact source tokens only after successful Save, retains originals and exposes manual history',async()=>{
 const base=fixture(),sourceBook=structuredClone(base),store=storage();sourceBook.title='Recovered original title';const sourceTab=createDraftProtection({book:base,getBook:()=>sourceBook,store,sessionId:'source-tab',...clock()}),source=await sourceTab.flush();let current=recoverDraft(base,source);const editor=createDraftProtection({book:base,getBook:()=>current,store,sessionId:'recovering-tab',...clock()});editor.stageRecovery(source);const own=await editor.flush();assert.equal(store.acknowledgments.size,0,'restoring and protecting is not a server save');assert.equal(store.rows.has(source.id),true);
 current={...current,revision:2};await editor.committed(current,own);assert.equal(store.acknowledgments.size,1);assert.equal(store.rows.has(source.id),true,'the other tab’s source draft remains intact');assert.equal(store.rows.has(own.id),false);current={...current,title:'Later approved title',revision:3};editor.rebase(current);assert.equal((await editor.candidates()).length,0,'an acknowledged source must not reappear after later edits');const archived=await editor.candidates({includeAcknowledged:true});assert.equal(archived.length,1);assert.equal(archived[0].acknowledgment.committedRevision,2);assert.equal(archived[0].draft.details.title,'Recovered original title');
 sourceBook.title='New unsaved text in the original tab';const newer=await sourceTab.flush();assert.notEqual(newer.token,source.token);const candidates=await editor.candidates();assert.equal(candidates.length,1);assert.equal(candidates[0].token,newer.token,'a later other-tab write is never hidden by an earlier receipt');assert.equal(store.acknowledgments.size,1);sourceTab.stop();editor.stop();
});

test('Close and reload carry recovery ancestry without acknowledging until a later successful Save',async()=>{
 const base=fixture(),local=structuredClone(base),store=storage();local.title='Recovered then closed';const source=record(base,local);await store.put(source);let first=recoverDraft(base,source);const one=createDraftProtection({book:base,getBook:()=>first,store,sessionId:'one',...clock()});one.stageRecovery(source);await one.close();assert.equal(store.acknowledgments.size,0);const intermediate=store.rows.get(base.id+':one');assert.deepEqual(intermediate.recoveredFrom,[{id:source.id,token:source.token,bookId:base.id}]);
 let second=recoverDraft(base,intermediate);const two=createDraftProtection({book:base,getBook:()=>second,store,sessionId:'two',...clock()});two.stageRecovery(intermediate);const ticket=await two.flush();second={...second,revision:2};await two.committed(second,ticket);assert.equal(store.acknowledgments.size,2);assert.ok(store.rows.has(source.id)&&store.rows.has(intermediate.id));second={...second,title:'A later server title',revision:3};two.rebase(second);assert.equal((await two.candidates()).length,0);assert.equal((await two.candidates({includeAcknowledged:true})).length,2);two.stop();
});

test('receipt writes are idempotent and failed acknowledgement never deletes its source draft',async()=>{
 const base=fixture(),local=structuredClone(base),store=storage();local.title='Local words';const source=record(base,local);await store.put(source);const controller=createDraftProtection({book:base,getBook:()=>local,store,...clock()});controller.stageRecovery(source);await assert.rejects(controller.committed(base),/newer saved book/);assert.equal(store.acknowledgments.size,0);const ticket=await controller.flush();await controller.committed({...local,revision:2},ticket);const first=[...store.acknowledgments.values()][0];await store.acknowledge({...first,committedRevision:99});assert.deepEqual([...store.acknowledgments.values()][0],first);controller.stop();
 const failing=createDraftProtection({book:base,getBook:()=>local,store:{...store,async acknowledge(){throw new Error('Quota');}},...clock()});failing.stageRecovery(source);const another=await failing.flush();await failing.committed({...local,revision:2},another);assert.equal(failing.status.state,'unavailable');assert.ok(store.rows.has(source.id));assert.ok(store.rows.has(another.id),'local recovery chain remains available after receipt failure');failing.stop();
});


test('manual recovery history labels acknowledged versions and prevents a no-difference restore',async()=>{
 const base=fixture(),local=structuredClone(base);local.title='Previously recovered';const source={...record(base,local),acknowledgment:{committedRevision:2}},listeners=new Map();let removed=false;const dialog={innerHTML:'',addEventListener:(name,handler)=>listeners.set(name,handler),showModal(){},close(){},remove(){removed=true;}};
 const result=chooseDraftRecovery({...local,revision:2},[source],{document:{createElement:()=>dialog,body:{append(){}}},discard:async()=>{throw new Error('Keep must not discard');}});assert.match(dialog.innerHTML,/Previously recovered and saved as revision 2/);assert.match(dialog.innerHTML,/previously recovered/);assert.match(dialog.innerHTML,/no differences to restore/);assert.match(dialog.innerHTML,/data-recovery-restore disabled/);assert.doesNotMatch(dialog.innerHTML,/They have not been saved as a book revision/);
 await listeners.get('click')({target:{closest:()=>({hasAttribute:name=>name==='data-recovery-keep'})},preventDefault(){}});assert.equal(await result,null);assert.equal(removed,true);
});
