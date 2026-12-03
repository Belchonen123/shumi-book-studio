import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createWorkspaceBackupStore} from './workspace-backups.mjs';
const work=fileURLToPath(new URL('../../../work/',import.meta.url));
async function fixture(){const dataDir=await mkdtemp(path.join(work,'workspace-backup-'));for(const name of ['library','assets','jobs','takes','rights','revisions/book'])await mkdir(path.join(dataDir,name),{recursive:true});for(const [name,text] of Object.entries({'library/book.json':'{"revision":4,"deletedAt":"example"}','assets/image.png':'exact original image bytes','jobs/job.json':'{"status":"paused"}','takes/book.json':'[{"text":"alternate"}]','rights/book.json':'[{"basis":"upload"}]','revisions/book/1.json':'{"revision":1}','.env.local':'SECRET_MUST_NEVER_ENTER_BACKUP','library/book.json.pending.tmp':'incomplete write'}))await writeFile(path.join(dataDir,name),text);return {dataDir,store:await createWorkspaceBackupStore({dataDir})};}
test('workspace snapshots preserve all content and recover into a separate verified folder without credentials',async()=>{
 const {dataDir,store}=await fixture(),record=await store.create();assert.equal(record.books,1);assert.equal(record.files,6);assert.equal((await store.list()).length,1);
 assert.ok((await store.verify(record.id)).verifiedAt);
 await writeFile(path.join(dataDir,'library/book.json'),'newer live content');const restored=await store.restoreCopy(record.id);assert.equal(restored.verified,true);assert.notEqual(restored.path,dataDir);
 assert.equal(await readFile(path.join(dataDir,'library/book.json'),'utf8'),'newer live content');assert.equal(await readFile(path.join(restored.path,'assets/image.png'),'utf8'),'exact original image bytes');assert.equal(await readFile(path.join(restored.path,'takes/book.json'),'utf8'),'[{"text":"alternate"}]');
 assert.equal((await readdir(restored.path)).includes('.env.local'),false);assert.equal((await readdir(path.join(restored.path,'library'))).length,1);
});
test('verification rejects altered backup bytes, traversal and concurrent snapshots',async()=>{
 const {dataDir,store}=await fixture(),first=store.create();await assert.rejects(store.create(),e=>e.status===409);const record=await first;
 const file=path.join(dataDir,'backups',record.id,'content','assets','image.png');await writeFile(file,'corrupt');await assert.rejects(store.verify(record.id),/verification failed/);await assert.rejects(store.restoreCopy(record.id),/verification failed/);
 await assert.rejects(store.verify('../library'),/saved backup/);
 const manifestPath=path.join(dataDir,'backups',record.id,'manifest.json'),manifest=JSON.parse(await readFile(manifestPath,'utf8'));manifest.files[0].path='library/../../.env.local';await writeFile(manifestPath,JSON.stringify(manifest));await assert.rejects(store.verify(record.id),/unsafe/);
});
