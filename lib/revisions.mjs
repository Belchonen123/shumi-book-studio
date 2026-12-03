import {mkdir,readFile,readdir,writeFile,rename} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const checks=()=>({editorial:false,tradition:false,rights:false,metadata:false});
function validBook(book){if(!book||!uuid.test(book.id)||!Number.isInteger(book.revision)||book.revision<1)throw fail('Invalid book revision.');}
function uniqueAssets(items){return [...new Map(items.filter(a=>a?.file).map(a=>[a.file,structuredClone(a)])).values()];}
export function revisionSummary(book,current=false){return {revision:book.revision,title:book.title,updatedAt:book.updatedAt,action:book.history?.at(-1)?.action||'Saved book',current,illustratedScenes:book.scenes?.filter(s=>s.image).length||0,characterReference:book.characterSheet?.url||null};}
export function restoreBookRevision(current,source){
 validBook(current);validBook(source);if(current.id!==source.id)throw fail('A revision must belong to this book.');
 const book=structuredClone(source),date=new Date().toISOString();delete book.deletedAt;book.revision=current.revision+1;book.createdAt=current.createdAt;book.updatedAt=date;book.checks=checks();
 book.characterHistory=uniqueAssets([...(source.characterHistory||[]),...(current.characterHistory||[]),current.characterSheet]).filter(a=>a.file!==book.characterSheet?.file);
 for(const scene of book.scenes){const latest=current.scenes.find(s=>s.index===scene.index);scene.imageHistory=uniqueAssets([...(scene.imageHistory||[]),...(latest?.imageHistory||[]),latest?.image]).filter(a=>a.file!==scene.image?.file);}
 book.history=[...(current.history||[]),{at:date,action:`Book revision ${source.revision} restored as revision ${book.revision}; review marks reset`,sourceRevision:source.revision}];
 return book;
}
export async function createRevisionStore({directory}){
 await mkdir(directory,{recursive:true});
 const folder=id=>{if(!uuid.test(id))throw fail('Invalid book ID.');return path.join(directory,id);};
 return {
  async snapshot(book){
   validBook(book);const dir=folder(book.id),target=path.join(dir,book.revision+'.json');await mkdir(dir,{recursive:true});
   try{await readFile(target);return;}catch(e){if(e.code!=='ENOENT')throw e;}
   const temp=target+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(book,null,2),{flag:'wx'});await rename(temp,target);
  },
  async get(current,revision){
   validBook(current);if(!Number.isInteger(revision)||revision<1)throw fail('Choose a saved revision.');if(current.revision===revision)return structuredClone(current);
   let book;try{book=JSON.parse(await readFile(path.join(folder(current.id),revision+'.json'),'utf8'));}catch(e){if(e.code==='ENOENT')throw fail('Saved revision not found.',404);throw e;}
   validBook(book);if(book.id!==current.id||book.revision!==revision)throw fail('Saved revision is invalid.');return book;
  },
  async list(current){
   validBook(current);let names;try{names=await readdir(folder(current.id));}catch(e){if(e.code==='ENOENT')names=[];else throw e;}
   const snapshots=await Promise.all(names.filter(n=>/^[1-9][0-9]*\.json$/.test(n)&&Number(n.slice(0,-5))!==current.revision).map(async n=>revisionSummary(await this.get(current,Number(n.slice(0,-5))))));
   return [...snapshots,revisionSummary(current,true)].sort((a,b)=>b.revision-a.revision);
  }
 };
}
