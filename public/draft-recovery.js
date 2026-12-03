// Browser-local recovery only. These records never approve or save a server revision.
const clone=value=>structuredClone(value);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const labels={manuscript:'Manuscript & creative direction',edition:'Pages, print format & cover',details:'Title & publishing details'};
const metadataKeys=['author','series','imprint','description','keywords'];
export const DRAFT_DATABASE='shumi-local-editing-drafts-v1';
export const DRAFT_DATABASE_VERSION=2;
const sourceKey=source=>JSON.stringify([source.id,source.token]);
const validSource=(source,bookId)=>source?.bookId===bookId&&typeof source.id==='string'&&source.id.length>0&&source.id.length<=250&&typeof source.token==='string'&&source.token.length>0&&source.token.length<=250;
export function editableDraft(book){
 const designs=book.scenes.map(scene=>{const design=clone(scene.design);for(const layer of design.layers)if(layer.id==='story')delete layer.text;return design;});
 return {
  manuscript:{scenes:book.scenes.map(({index,text,art,source})=>({index,text,art,source})),characterGuide:book.characterGuide,parentNote:book.parentNote,discussion:clone(book.discussion),editorial:clone(book.editorial??null)},
  edition:{layout:book.layout,format:clone(book.format),pageSequence:clone(book.pageSequence??null),referenceStyle:clone(book.referenceStyle??null),coverDesign:clone(book.coverDesign??null),designs},
  details:{title:book.title,metadata:Object.fromEntries(metadataKeys.map(key=>[key,clone(book.metadata[key]??(key==='keywords'?[]:''))]))}
 };
}
function validRecord(record){return record?.version===1&&typeof record.id==='string'&&typeof record.token==='string'&&typeof record.bookId==='string'&&Number.isInteger(record.baseRevision)&&typeof record.savedAt==='string'&&record.base&&record.draft&&Object.keys(labels).every(key=>record.base[key]&&record.draft[key])&&[record.base,record.draft].every(value=>Array.isArray(value.manuscript.scenes)&&Array.isArray(value.edition.designs));}
export function planDraftRecovery(book,record){
 if(!validRecord(record)||record.bookId!==book.id)throw new Error('This recovery record does not belong to the opened book.');
 const current=editableDraft(book),compatible=record.draft.manuscript.scenes.length===book.scenes.length&&record.draft.manuscript.scenes.every((scene,index)=>scene.index===book.scenes[index].index)&&record.draft.edition.designs.length===book.scenes.length;
 const changes=Object.keys(labels).filter(key=>!same(record.draft[key],record.base[key])&&!same(record.draft[key],current[key])).map(key=>({key,label:labels[key],conflict:!same(current[key],record.base[key]),local:record.draft[key],server:current[key]}));
 return {compatible,changedRevision:book.revision!==record.baseRevision,baseRevision:record.baseRevision,currentRevision:book.revision,changes,conflicts:changes.filter(change=>change.conflict)};
}
export function recoverDraft(book,record,choices={}){
 const plan=planDraftRecovery(book,record);if(!plan.compatible)throw new Error('The saved scene list changed. Download this draft to recover its text separately.');
 const next=clone(book),units=editableDraft(book);
 for(const change of plan.changes){if(change.conflict&&!['local','server'].includes(choices[change.key]))throw new Error('Choose which version to keep for '+change.label+'.');if(!change.conflict||choices[change.key]==='local')units[change.key]=clone(change.local);}
 const manuscript=units.manuscript,edition=units.edition;
 Object.assign(next,{title:units.details.title,metadata:{...next.metadata,...units.details.metadata},layout:edition.layout,format:edition.format,characterGuide:manuscript.characterGuide,parentNote:manuscript.parentNote,discussion:manuscript.discussion});
 for(const [key,value]of Object.entries({editorial:manuscript.editorial,pageSequence:edition.pageSequence,referenceStyle:edition.referenceStyle,coverDesign:edition.coverDesign})){if(value===null)delete next[key];else next[key]=value;}
 next.scenes.forEach((scene,index)=>{Object.assign(scene,manuscript.scenes[index]);scene.design=edition.designs[index];for(const layer of scene.design.layers)if(layer.id==='story')layer.text=scene.text;});
 // Asset provenance, immutable identities, revision and saved AI evidence remain current.
 next.checks=Object.fromEntries(Object.keys(next.checks||{}).map(key=>[key,false]));
 return next;
}

export function createIndexedDraftStore(indexedDB=globalThis.indexedDB){
 let connection;
 const open=()=>connection??=(new Promise((resolve,reject)=>{
  if(!indexedDB){reject(new Error('Local browser storage is unavailable.'));return;}
  const request=indexedDB.open(DRAFT_DATABASE,DRAFT_DATABASE_VERSION);
  request.onupgradeneeded=()=>{const db=request.result;if(!db.objectStoreNames.contains('drafts')){const store=db.createObjectStore('drafts',{keyPath:'id'});store.createIndex('bookId','bookId');}if(!db.objectStoreNames.contains('acknowledgments')){const receipts=db.createObjectStore('acknowledgments',{keyPath:'key'});receipts.createIndex('bookId','bookId');}};
  request.onerror=()=>reject(request.error||new Error('Local browser storage could not open.'));
  request.onblocked=()=>reject(new Error('Close older studio tabs to enable local draft storage.'));
  request.onsuccess=()=>{request.result.onversionchange=()=>request.result.close();resolve(request.result);};
 }));
 const transaction=async(mode,run,storeName='drafts')=>{const db=await open();return new Promise((resolve,reject)=>{const tx=db.transaction(storeName,mode);let result;tx.oncomplete=()=>resolve(result);tx.onerror=tx.onabort=()=>reject(tx.error||new Error('Local draft storage failed.'));try{run(tx.objectStore(storeName),value=>{result=value;});}catch(error){try{tx.abort();}catch{}reject(error);}});};
 return {
  list(bookId){return transaction('readonly',(store,set)=>{const request=store.index('bookId').getAll(bookId);request.onsuccess=()=>set(request.result);});},
  put(record){return transaction('readwrite',store=>store.put(record));},
  listAcknowledgments(bookId){return transaction('readonly',(store,set)=>{const request=store.index('bookId').getAll(bookId);request.onsuccess=()=>set(request.result);},'acknowledgments');},
  acknowledge(receipt){return transaction('readwrite',(store,set)=>{const key=sourceKey(receipt),request=store.get(key);request.onsuccess=()=>{if(request.result){set(request.result);return;}const value={...clone(receipt),key};store.put(value);set(value);};},'acknowledgments');},
  removeIf(id,token){return transaction('readwrite',(store,set)=>{const request=store.get(id);request.onsuccess=()=>{if(request.result?.token===token){store.delete(id);set(true);}else set(false);};});}
 };
}

/** A fresh session ID deliberately avoids duplicated-tab/sessionStorage collisions. */
export function createDraftProtection({book,getBook,isDirty=()=>true,store=createIndexedDraftStore(),sessionId=globalThis.crypto.randomUUID(),onStatus=()=>{},delay=650,poll=1800,setTimer=setTimeout,clearTimer=clearTimeout,now=()=>new Date().toISOString()}){
 let baseline=clone(book),timer=null,chain=Promise.resolve(),closed=false,lastRecord=null,lastValue=null,status={state:'idle'},epoch=0;
 const id=book.id+':'+sessionId,recoveredSources=new Map();
 const report=(state,extra={})=>{status={state,...extra};if(!closed)onStatus(status);};
 const schedule=ms=>{clearTimer(timer);if(!closed)timer=setTimer(()=>{timer=null;void flush();},ms);};
 const enqueue=fn=>{const pending=chain.then(fn,fn);chain=pending.catch(()=>{});return pending;};
 async function flush(){
  clearTimer(timer);timer=null;if(closed||!isDirty())return lastRecord;
  const current=getBook();if(!current||current.id!==book.id)return null;
  let draft;try{draft=editableDraft(current);}catch{report('unavailable');return null;}
  if(lastValue&&same(lastValue,draft)){if(status.state!=='unavailable')report('protected',{savedAt:lastRecord?.savedAt});schedule(poll);return lastRecord;}
  const generation=epoch,record={version:1,id,token:globalThis.crypto.randomUUID(),bookId:book.id,sessionId,title:current.title,baseRevision:baseline.revision,base:editableDraft(baseline),draft,savedAt:now(),...(recoveredSources.size?{recoveredFrom:[...recoveredSources.values()].map(clone)}:{})};
  report('saving');
  return enqueue(async()=>{
   if(generation!==epoch||closed)return null;
   try{await store.put(record);if(generation===epoch){lastRecord=record;lastValue=draft;report('protected',{savedAt:record.savedAt});}return record;}
   catch{report('unavailable');return null;}
   finally{if(!closed&&isDirty()&&generation===epoch&&status.state!=='unavailable')schedule(poll);}
  });
 }
 return {
  get status(){return status;},get sessionId(){return sessionId;},
  touch(){if(closed)return;report('saving');schedule(delay);},flush,
  stageRecovery(record){
   if(!validRecord(record)||record.bookId!==book.id)throw new Error('This recovery record belongs to a different book.');
   for(const source of [...(Array.isArray(record.recoveredFrom)?record.recoveredFrom:[]),record])if(validSource(source,book.id))recoveredSources.set(sourceKey(source),{id:source.id,token:source.token,bookId:book.id});
  },
  async candidates({includeAcknowledged=false}={}){try{
   const [records,receipts]=await Promise.all([store.list(book.id),store.listAcknowledgments?.(book.id)||[]]),acknowledged=new Map(receipts.filter(receipt=>validSource(receipt,book.id)).map(receipt=>[sourceKey(receipt),receipt]));
   return records.filter(validRecord).flatMap(record=>{try{const receipt=acknowledged.get(sourceKey(record)),different=planDraftRecovery(getBook()||baseline,record).changes.length;if(receipt)return includeAcknowledged?[{...record,acknowledgment:receipt}]:[];return different?[record]:[];}catch{return [];}}).sort((a,b)=>b.savedAt.localeCompare(a.savedAt));
  }catch{report('unavailable');return [];}},
  async discard(record){try{return await store.removeIf(record.id,record.token);}catch{report('unavailable');return false;}},
  async committed(saved,ticket=lastRecord){
   if(saved?.id!==book.id||!Number.isInteger(saved.revision)||saved.revision<=baseline.revision)throw new Error('A newer saved book revision is required to acknowledge recovered drafts.');
   const sources=[...recoveredSources.values()].map(clone),committedAt=now();
   clearTimer(timer);timer=null;epoch++;baseline=clone(saved);lastValue=null;lastRecord=null;
   await enqueue(async()=>{try{
    for(const source of sources){await store.acknowledge({...source,committedRevision:saved.revision,committedAt});recoveredSources.delete(sourceKey(source));}
    if(ticket?.id===id)await store.removeIf(ticket.id,ticket.token);report('idle');
   }catch{report('unavailable');}});
  },
  rebase(saved){baseline=clone(saved);},
  async close(){await flush();closed=true;clearTimer(timer);timer=null;await chain;},
  stop(){closed=true;clearTimer(timer);timer=null;}
 };
}

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function summary(key,value){if(key==='details')return value.title+' · '+(value.metadata.author||'Author not set');if(key==='edition')return value.format.trim.join(' × ')+' inches · '+value.format.pages+' pages · '+value.layout+' layout';return value.scenes.length+' scenes · '+value.scenes.reduce((sum,scene)=>sum+String(scene.text).split(/\s+/).filter(Boolean).length,0)+' story words\nOpening: '+String(value.scenes[0]?.text||'').slice(0,320)+'\nEnding: '+String(value.scenes.at(-1)?.text||'').slice(0,320);}
/** This dialog only chooses a local draft; it never writes a book to the server. */
export function chooseDraftRecovery(book,records,{discard,document=globalThis.document}={}){
 if(!records.length)return Promise.resolve(null);
 return new Promise(resolve=>{
  let selected=0,finished=false;const dialog=document.createElement('dialog');dialog.className='draft-recovery-dialog';
  const finish=value=>{if(finished)return;finished=true;dialog.close();dialog.remove();resolve(value);};
  function render(){
   if(!records.length){finish(null);return;}selected=Math.min(selected,records.length-1);const record=records[selected],plan=planDraftRecovery(book,record);
   dialog.innerHTML=`<form method="dialog"><p class="eyebrow">RECOVERABLE LOCAL DRAFT</p><h2>Continue where you left off.</h2><p>${record.acknowledgment?`Previously recovered and saved as revision ${esc(record.acknowledgment.committedRevision)}. This local copy is retained for reference; the current book may include later edits.`:'These edits are protected in this browser. They have not been saved as a book revision.'}</p><label class="field">Choose a draft<select data-recovery-record>${records.map((item,index)=>`<option value="${index}" ${index===selected?'selected':''}>${esc(new Date(item.savedAt).toLocaleString())} · based on revision ${item.baseRevision}${item.acknowledgment?' · previously recovered':''}</option>`).join('')}</select></label><p class="status-note">${plan.changedRevision?`The server book is now revision ${book.revision}; this draft started at revision ${record.baseRevision}. Choose explicitly where both versions changed.`:'The server book is still at the revision this draft started from.'} Current artwork files and revision history stay with the book.</p>${!plan.changes.length?'<p class="fine">This draft has no differences to restore. You can download it or keep the saved book.</p>':''}${!plan.compatible?'<p role="alert">The scene list changed. Download this draft to recover its text separately.</p>':''}${plan.changes.map(change=>`<section class="draft-recovery-group"><h3>${esc(change.label)}</h3><div class="draft-recovery-compare"><div><b>Saved book</b><p>${esc(summary(change.key,change.server))}</p></div><div><b>Local draft</b><p>${esc(summary(change.key,change.local))}</p></div></div>${change.conflict?`<label class="field">Both versions changed. Keep:<select data-recovery-choice="${change.key}" required><option value="">Choose a version</option><option value="server">Saved book version</option><option value="local">Local draft version</option></select></label>`:'<p class="fine">Only the local draft changed this part.</p>'}</section>`).join('')}<p class="fine">Restore places the chosen edits in the editor. Review them, then use Save changes to commit them. Review checkmarks will be reset.</p><div class="draft-recovery-actions"><button type="button" class="button primary" data-recovery-restore ${!plan.compatible||!plan.changes.length||plan.conflicts.length?'disabled':''}>Restore chosen edits</button><button type="button" class="button" data-recovery-keep>Keep saved book for now</button><button type="button" class="tool" data-recovery-download>Download this draft</button><button type="button" class="tool danger" data-recovery-discard>Discard this local draft</button></div><p data-recovery-error role="alert"></p></form>`;
  }
  dialog.addEventListener('change',event=>{if(event.target.hasAttribute('data-recovery-record')){selected=Number(event.target.value);render();}else if(event.target.hasAttribute('data-recovery-choice'))dialog.querySelector('[data-recovery-restore]').disabled=[...dialog.querySelectorAll('[data-recovery-choice]')].some(field=>!field.value);});
  dialog.addEventListener('click',async event=>{const button=event.target.closest('button');if(!button)return;event.preventDefault();const record=records[selected];if(button.hasAttribute('data-recovery-keep'))finish(null);else if(button.hasAttribute('data-recovery-restore')){try{const choices=Object.fromEntries([...dialog.querySelectorAll('[data-recovery-choice]')].map(field=>[field.dataset.recoveryChoice,field.value]));finish({book:recoverDraft(book,record,choices),record});}catch(error){dialog.querySelector('[data-recovery-error]').textContent=error.message;}}else if(button.hasAttribute('data-recovery-discard')){button.disabled=true;if(await discard(record)){records.splice(selected,1);render();}else{button.disabled=false;dialog.querySelector('[data-recovery-error]').textContent='This draft changed in another tab or could not be removed. Reopen recovery to refresh it.';}}else if(button.hasAttribute('data-recovery-download')){const url=URL.createObjectURL(new Blob([JSON.stringify(record,null,2)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download='Shumi-local-draft-'+record.bookId+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}});
  dialog.addEventListener('cancel',event=>{event.preventDefault();finish(null);});render();document.body.append(dialog);dialog.showModal();
 });
}
