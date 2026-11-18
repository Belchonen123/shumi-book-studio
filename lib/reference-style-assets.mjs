import {readFile,writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
export const referenceAssetNames=Object.freeze({'playground-picturebook':'playground-picturebook-style.png'});
export async function referenceStylePreview(root,id){const name=referenceAssetNames[id];if(!name)throw new Error('Choose a saved reference style.');return readFile(path.join(root,'reference-assets',name));}
export async function ensureStyleReference(book,{root,assets}){
 if(!book.referenceStyle)return book;
 const id=book.referenceStyle.id;if(!referenceAssetNames[id])throw new Error('Choose a saved reference style.');
 if(book.styleReference?.presetId===id)return book;
 const bytes=await referenceStylePreview(root,id);
 if(bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw new Error('The saved style reference is not a PNG.');
 await mkdir(assets,{recursive:true});const file=book.id+'-style-'+randomUUID()+'.png';await writeFile(path.join(assets,file),bytes,{flag:'wx'});
 book.styleReference={file,url:'/assets/'+file,width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20),presetId:id,role:'visual-style-only',sourceName:'User-provided David playground book',createdAt:new Date().toISOString()};
 return book;
}
export async function styleReferenceBuffer(book,assets){if(!book.referenceStyle)return undefined;if(!book.styleReference?.file)throw new Error('Save the selected reference style before generating artwork.');return readFile(path.join(assets,book.styleReference.file));}
