import {mkdir,readdir,lstat,readFile,writeFile,copyFile,rename,rm} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';

// Explicit content roots exclude API credentials, runtime configuration and generated caches.
const CONTENT_ROOTS=new Set(['library','assets','revisions','jobs','resources','proofs','issues','rights','takes','imported-reviews','releases','series','accounting','production-batches','publishing']);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const hashFile=async file=>{const hash=createHash('sha256');for await(const bytes of createReadStream(file))hash.update(bytes);return hash.digest('hex');};
function safeRelative(value){
 if(typeof value!=='string'||value.includes('\\')||value.startsWith('/')||value.includes(':')||value.split('/').some(p=>!p||p==='.'||p==='..')||!CONTENT_ROOTS.has(value.split('/')[0]))throw fail('Backup contains an unsafe content path.');
 return value;
}
async function inventory(root,excludeFiles=new Set()){
 const files=[];
 async function walk(relative){
  const full=path.join(root,relative);if(excludeFiles.has(path.resolve(full))||/^\.env(?:\.|$)/i.test(path.basename(full)))return;const stat=await lstat(full);
  if(stat.isSymbolicLink())throw fail('Linked files cannot be included in a workspace backup.');
  if(stat.isDirectory()){for(const name of (await readdir(full)).sort()){if(name.endsWith('.tmp'))continue;await walk(path.join(relative,name));}}
  else if(stat.isFile()){const name=relative.split(path.sep).join('/');safeRelative(name);files.push({path:name,bytes:stat.size});if(files.length>50000)throw fail('This workspace exceeds the current 50,000-file backup limit.');}
 }
 for(const name of [...CONTENT_ROOTS].sort()){try{await walk(name);}catch(error){if(error.code!=='ENOENT')throw error;}}
 return files;
}
async function readManifest(folder){
 const record=JSON.parse(await readFile(path.join(folder,'manifest.json'),'utf8'));
 if(record.version!==1||!UUID.test(record.id)||!Array.isArray(record.files)||record.files.length>50000)throw fail('Backup manifest is invalid.');
 const seen=new Set();for(const entry of record.files){safeRelative(entry.path);if(seen.has(entry.path)||!/^[a-f0-9]{64}$/.test(entry.sha256)||!Number.isSafeInteger(entry.bytes)||entry.bytes<0)throw fail('Backup manifest entry is invalid.');seen.add(entry.path);}
 return record;
}
export async function createWorkspaceBackupStore({dataDir,backupDir=path.join(dataDir,'backups'),excludeFiles=[]}){
 dataDir=path.resolve(dataDir);backupDir=path.resolve(backupDir);await mkdir(backupDir,{recursive:true});let busy=false;
 const excluded=new Set(excludeFiles.map(file=>path.resolve(file)));
 const folder=id=>{if(!UUID.test(id||''))throw fail('Choose a saved backup.');return path.join(backupDir,id);};
 const summary=m=>({id:m.id,createdAt:m.createdAt,reason:m.reason,files:m.files.length,bytes:m.files.reduce((n,f)=>n+f.bytes,0),books:m.books,excludes:['API keys','browser-only drafts','temporary exports']});
 async function verify(id){
  const base=folder(id),manifest=await readManifest(base);if(manifest.id!==id)throw fail('Backup identity does not match its folder.');
  for(const item of manifest.files){const file=path.join(base,'content',item.path);const realInventory=await lstat(file);if(!realInventory.isFile()||realInventory.isSymbolicLink()||realInventory.size!==item.bytes||await hashFile(file)!==item.sha256)throw fail('Backup verification failed for '+item.path+'.');}
  const actual=await inventory(path.join(base,'content'));if(actual.length!==manifest.files.length)throw fail('Backup contains unexpected files.');
  return {...summary(manifest),verifiedAt:new Date().toISOString()};
 }
 return {
  get busy(){return busy;},
  async list(){const records=[];for(const id of await readdir(backupDir)){if(!UUID.test(id))continue;try{records.push(summary(await readManifest(folder(id))));}catch{records.push({id,unreadable:true});}}return records.sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||''));},
  async create({reason='manual'}={}){
   if(busy)throw fail('A workspace backup operation is already running.',409);busy=true;
   const id=randomUUID(),pending=path.resolve(backupDir,'.pending-'+id);
   try{
    const content=path.join(pending,'content');await mkdir(content,{recursive:true});
    const initial=await inventory(dataDir,excluded),entries=[];
    for(const item of initial){const source=path.join(dataDir,item.path),target=path.join(content,item.path);await mkdir(path.dirname(target),{recursive:true});await copyFile(source,target);entries.push({...item,bytes:(await lstat(target)).size,sha256:await hashFile(target)});}
    // Verify the complete live set after copying: a snapshot is published only if its
    // files match one stable source state. Edits during a copy require a fresh backup.
    const latest=await inventory(dataDir,excluded);if(JSON.stringify(latest)!==JSON.stringify(initial))throw fail('The workspace changed during backup. Try again after editing or production finishes.',409);
    for(const item of entries)if(await hashFile(path.join(dataDir,item.path))!==item.sha256)throw fail('The workspace changed during backup. Try again after editing or production finishes.',409);
    const manifest={version:1,id,createdAt:new Date().toISOString(),reason:reason==='scheduled'?'scheduled':'manual',books:entries.filter(f=>/^library\/[^/]+\.json$/.test(f.path)).length,files:entries};
    await writeFile(path.join(pending,'manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx'});await rename(pending,folder(id));return summary(manifest);
   }catch(error){
    // Only remove this operation's generated staging folder, never a published backup.
    if(path.dirname(pending)===backupDir&&path.basename(pending)==='.pending-'+id)await rm(pending,{recursive:true,force:true}).catch(()=>{});
    throw error;
   }finally{busy=false;}
  },
  verify,
  async restoreCopy(id){
   if(busy)throw fail('A workspace backup operation is already running.',409);busy=true;
   try{
    await verify(id);const manifest=await readManifest(folder(id)),recoveryId=randomUUID(),target=path.join(dataDir,'recovered-workspaces',recoveryId);await mkdir(target,{recursive:true});
    for(const item of manifest.files){const destination=path.join(target,item.path);await mkdir(path.dirname(destination),{recursive:true});await copyFile(path.join(folder(id),'content',item.path),destination);if(await hashFile(destination)!==item.sha256)throw fail('The recovery copy did not pass verification.');}
    const record={backupId:id,recoveryId,path:target,createdAt:new Date().toISOString(),files:manifest.files.length,books:manifest.books,verified:true};await writeFile(path.join(target,'recovery.json'),JSON.stringify(record,null,2));return record;
   }finally{busy=false;}
  }
 };
}
