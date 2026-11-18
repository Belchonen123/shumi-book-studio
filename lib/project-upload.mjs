import {mkdtemp,open,unlink,rmdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {inspectProjectPackageFile,PACKAGE_LIMITS} from './project-packages.mjs';

const tooLarge=()=>Object.assign(new Error('The project package exceeds the 384 MiB upload limit.'),{status:413});
export async function inspectProjectUpload(req,{temporaryRoot=tmpdir()}={}){
 if(!['application/zip','application/octet-stream','application/x-zip-compressed'].includes((req.headers['content-type']||'').split(';')[0]))throw new Error('Upload the original ZIP package as application/zip.');
 if(Number(req.headers['content-length']||0)>PACKAGE_LIMITS.archiveBytes)throw tooLarge();
 const directory=await mkdtemp(path.join(temporaryRoot,'shumi-project-')),filename=path.join(directory,'upload.zip');let file;
 try{
  file=await open(filename,'wx',0o600);let size=0;
  for await(const chunk of req){size+=chunk.length;if(size>PACKAGE_LIMITS.archiveBytes)throw tooLarge();await file.writeFile(chunk);}
  await file.close();file=null;
  return await inspectProjectPackageFile(filename);
 }finally{
  if(file)await file.close();
  await unlink(filename).catch(error=>{if(error.code!=='ENOENT')throw error;});
  await rmdir(directory);
 }
}
