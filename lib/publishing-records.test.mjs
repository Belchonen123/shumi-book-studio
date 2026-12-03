import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {createPublishingRecordsStore,validatePublishingDetails,RELEASE_CHECKLIST} from './publishing-records.mjs';
import {bookContentHash} from './proof-records.mjs';
import {makeBook,options} from './core.mjs';
const work=fileURLToPath(new URL('../../../work/',import.meta.url));
const complete=()=>Object.fromEntries(RELEASE_CHECKLIST.map(key=>[key,true]));
async function fixture(){const directory=await mkdtemp(path.join(work,'publishing-fixture-')),a=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline'})),b=structuredClone(a);b.id=randomUUID();b.title='The next book';const books=new Map([[a.id,a],[b.id,b]]),loadBook=async id=>books.get(id)?structuredClone(books.get(id)):null,store=await createPublishingRecordsStore({directory,loadBook});return {directory,books,a,b,store,loadBook};}
async function edition(f,extra={}){return f.store.saveEdition(f.a.id,{expectedRevision:0,name:'First paperback',language:'English',...extra});}
async function capture(f,e,extra={}){const book=f.books.get(f.a.id);return f.store.createRelease(book.id,{editionId:e.id,expectedEditionRevision:e.revision,expectedBookRevision:book.revision,expectedContentHash:bookContentHash(book),actor:'Local Publisher',note:'Captured for review.',...extra});}
async function advance(f,release,status,extra={}){const book=f.books.get(f.a.id);return f.store.transitionRelease(release.id,{expectedRevision:release.revision,expectedBookRevision:book.revision,expectedContentHash:bookContentHash(book),status,actor:'Local Publisher',note:'This step was completed locally.',...extra});}

test('series preserve explicit order and editable guide, persist, and reject stale or missing members without book writes',async()=>{
 const f=await fixture(),original=JSON.stringify([...f.books.values()]);const series=await f.store.saveSeries({expectedRevision:0,name:'Stories of Kindness',description:'Read together.',bookIds:[f.b.id,f.a.id],guide:{voice:'Warm and concrete',characterContinuity:'Keep Ruth’s clothing consistent.'}});assert.deepEqual(series.bookIds,[f.b.id,f.a.id]);assert.equal(series.guide.voice,'Warm and concrete');
 const changed=await f.store.saveSeries({...series,expectedRevision:1,bookIds:[f.a.id,f.b.id]});assert.equal(changed.revision,2);await assert.rejects(f.store.saveSeries({...series,expectedRevision:1}),error=>error.status===409);await assert.rejects(f.store.saveSeries({...changed,expectedRevision:2,bookIds:[f.a.id,f.a.id]}),/distinct/);await assert.rejects(f.store.saveSeries({...changed,expectedRevision:2,bookIds:[randomUUID()]}),error=>error.status===404);await assert.rejects(f.store.getSeries('../outside'),/Invalid/);
 const reopened=await createPublishingRecordsStore({directory:f.directory,loadBook:f.loadBook});assert.deepEqual((await reopened.listSeries())[0].bookIds,[f.a.id,f.b.id]);assert.equal(JSON.stringify([...f.books.values()]),original);
});

test('edition and release snapshot retain exact content and require all current revision anchors',async()=>{
 const f=await fixture(),e=await edition(f,{isbn:'978-0-306-40615-7'});const record=await capture(f,e);assert.equal(record.status,'draft');assert.equal(record.current,true);assert.equal(record.isbn,'9780306406157');assert.ok(Object.values(record.checklist).every(value=>value===false));assert.equal(record.snapshot,undefined);
 const stored=await f.store.getRelease(record.id);assert.deepEqual(stored.snapshot,f.a);stored.snapshot.title='Local mutation must not persist';assert.equal((await f.store.getRelease(record.id)).snapshot.title,f.a.title);const listed=await f.store.listReleases(f.a.id);assert.equal(listed.currentContentHash,bookContentHash(f.a));assert.equal(listed.records[0].snapshot,undefined);
 await assert.rejects(capture(f,e,{expectedBookRevision:2}),error=>error.status===409);await assert.rejects(capture(f,e,{expectedContentHash:'0'.repeat(64)}),error=>error.status===409);await assert.rejects(capture(f,e,{expectedEditionRevision:2}),error=>error.status===409);await assert.rejects(capture(f,e,{status:'published'}),/starts as a draft/);await assert.rejects(f.store.saveEdition(f.b.id,{...e,expectedRevision:1}),/belonging/);
});

test('release steps are explicit and append-only; proof checks and publication date guard later states',async()=>{
 const f=await fixture(),original=JSON.stringify(f.a),e=await edition(f);let record=await capture(f,e);const first=structuredClone(record.history[0]);await assert.rejects(advance(f,record,'published'),/next release step/);await assert.rejects(advance(f,record,'in-review',{actor:''}),/Recorded by/);record=await advance(f,record,'in-review');record=await advance(f,record,'proof-ordered');await assert.rejects(advance(f,record,'proof-reviewed'),/six/);record=await advance(f,record,'proof-reviewed',{checklist:complete()});record=await advance(f,record,'submitted');await assert.rejects(advance(f,record,'published'),/publication date/);record=await advance(f,record,'published',{publicationDate:'2026-11-18',publicationUrl:'https://example.com/book'});assert.equal(record.revision,6);assert.equal(record.history.length,6);assert.deepEqual(record.history[0],first);assert.deepEqual(record.history.map(event=>event.to),['draft','in-review','proof-ordered','proof-reviewed','submitted','published']);assert.equal(record.selfRecorded,true);assert.deepEqual(record.allowedTransitions,[]);await assert.rejects(advance(f,record,'draft'),/final/);assert.equal(JSON.stringify(f.a),original);assert.ok(Object.values(f.a.checks).every(value=>!value),'release records never approve a book');
});

test('returning to draft preserves historical decisions but resets current self-recorded checks',async()=>{
 const f=await fixture(),e=await edition(f);let record=await capture(f,e);record=await advance(f,record,'in-review',{checklist:complete()});const event=structuredClone(record.history[1]);record=await advance(f,record,'draft',{checklist:complete()});assert.ok(Object.values(record.checklist).every(value=>!value));assert.deepEqual(record.history[1],event);
});

test('new book revision or same-revision content/art drift makes old release historical and blocks every transition',async()=>{
 const f=await fixture(),e=await edition(f);let record=await capture(f,e);f.a.revision++;let current=await f.store.getRelease(record.id);assert.equal(current.current,false);assert.equal(current.bookChanged,true);assert.deepEqual(current.allowedTransitions,[]);await assert.rejects(advance(f,record,'in-review'),error=>error.status===409&&/fresh release/.test(error.message));
 record=await capture(f,e);f.a.scenes[0].image={file:'replacement.png',reference:'new-cast.png'};current=await f.store.getRelease(record.id);assert.equal(current.current,false);await assert.rejects(advance(f,record,'in-review'),/fresh release/);assert.equal((await f.store.getRelease(record.id)).snapshot.scenes[0].image,null);
});

test('changing edition metadata requires a new release while retaining the original snapshot and records',async()=>{
 const f=await fixture();let e=await edition(f),record=await capture(f,e);e=await f.store.saveEdition(f.a.id,{...e,expectedRevision:e.revision,name:'Revised paperback',notes:'Corrected imprint record'});const old=await f.store.getRelease(record.id);assert.equal(old.current,false);assert.equal(old.editionChanged,true);assert.equal(old.bookChanged,false);assert.equal(old.editionName,'First paperback');await assert.rejects(advance(f,record,'in-review'),/fresh release/);const fresh=await capture(f,e);assert.equal(fresh.editionName,'Revised paperback');assert.equal(fresh.current,true);assert.equal((await f.store.listReleases(f.a.id)).records.length,2);
});

test('concurrent optimistic saves and transitions accept one writer and preserve the winning history',async()=>{
 const f=await fixture();const series=await f.store.saveSeries({expectedRevision:0,name:'Original series',bookIds:[]});const other=await createPublishingRecordsStore({directory:f.directory,loadBook:f.loadBook});const updates=await Promise.allSettled([f.store.saveSeries({...series,expectedRevision:1,name:'One writer'}),other.saveSeries({...series,expectedRevision:1,name:'Other writer'})]);assert.equal(updates.filter(row=>row.status==='fulfilled').length,1);assert.equal(updates.find(row=>row.status==='rejected').reason.status,409);
 const e=await edition(f),record=await capture(f,e),results=await Promise.allSettled([advance(f,record,'in-review'),advance({...f,store:other},record,'in-review')]);assert.equal(results.filter(row=>row.status==='fulfilled').length,1);assert.equal((await f.store.getRelease(record.id)).history.length,2);
});

test('publication detail validation rejects unsafe links, invalid ISBN/date and malformed checklists',async()=>{
 assert.equal(validatePublishingDetails({isbn:'0-306-40615-2'}).isbn,'0306406152');assert.equal(validatePublishingDetails({publicationDate:'2024-02-29'}).publicationDate,'2024-02-29');for(const input of [{isbn:'9780306406158'},{publicationUrl:'javascript:alert(1)'},{publicationUrl:'https://user:pass@example.com/'},{publicationDate:'2026-02-30'},{publicationDate:'2026-99-99'}])assert.throws(()=>validatePublishingDetails(input),error=>error.status===400);
 const f=await fixture(),e=await edition(f),record=await capture(f,e);await assert.rejects(advance(f,record,'in-review',{checklist:{rights:'yes'}}),/true or false/);await assert.rejects(advance(f,record,'in-review',{checklist:{approved:true}}),/Unknown/);
});

test('snapshot integrity is verified after restart and canonical content hash ignores key order only',async()=>{
 const f=await fixture(),e=await edition(f),record=await capture(f,e),reordered=Object.fromEntries(Object.entries(f.a).reverse());assert.equal(bookContentHash(reordered),record.contentHash);const reopened=await createPublishingRecordsStore({directory:f.directory,loadBook:f.loadBook});assert.equal((await reopened.getRelease(record.id)).contentHash,record.contentHash);const file=path.join(f.directory,'releases',record.id+'.json'),saved=JSON.parse(await readFile(file,'utf8'));saved.snapshot.scenes[0].text='Tampered stored content';await writeFile(file,JSON.stringify(saved));await assert.rejects(reopened.getRelease(record.id),/invalid/);
});
