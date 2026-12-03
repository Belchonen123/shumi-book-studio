import {stampCharacterAsset} from './change-tracking.mjs';
import {resizeDesign,normalizeBookFormat} from '../public/book-format.js';
import {mkdir,readFile,readdir,writeFile,rename} from 'node:fs/promises';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {validateDesign} from './design.mjs';
import {createEditorialDraft,validateEditorial} from './editorial.mjs';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const pngName=/^[0-9a-f-]+(?:characters-)?[0-9a-f-]+\.png$/;
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
function label(value){if(typeof value!=='string'||value.trim().length<2||value.trim().length>100)throw fail('Use a resource name between 2 and 100 characters.');return value.trim();}
function png(bytes){if(bytes.length<24||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||bytes.toString('ascii',12,16)!=='IHDR')throw fail('The character reference is not a valid PNG.');return bytes;}
function summary(r){return {id:r.id,type:r.type,name:r.name,createdAt:r.createdAt,sourceBookId:r.sourceBookId,sourceRevision:r.sourceRevision,layout:r.layout,fontPalette:r.fontPalette,colors:r.colors,guide:r.type==='style'?r.guide:undefined,previewUrl:r.type==='cast'?`/api/resources/${r.id}/reference.png`:undefined};}
const styleFonts=['Source Serif 4','Source Sans 3','Georgia','Arial','Verdana'];
export function validatePublisherStyle(input){
 if(!input||typeof input!=='object'||Array.isArray(input))throw fail('A publisher style guide must be an object.');
 const guide={name:label(input.name)};
 for(const [key,max] of Object.entries({voice:900,vocabulary:500,avoid:500,artDirection:900,series:240})){
  const value=input[key]??'';if(typeof value!=='string'||value.length>max)throw fail(`${key} must be text of at most ${max} characters.`);guide[key]=value.replace(/\r\n/g,'\n').trim();
 }
 const t=input.typography;
 if(!t||!styleFonts.includes(t.font)||typeof t.size!=='number'||!Number.isFinite(t.size)||t.size<8||t.size>90||!/^#[a-f0-9]{6}$/i.test(t.color))throw fail('Choose a supported font, an 8–90 point text size and a six-digit text color.');
 guide.typography={font:t.font,size:t.size,color:t.color.toLowerCase()};return guide;
}
function styleContext(guide){return [`Publisher style: ${guide.name}`,guide.voice&&`Voice: ${guide.voice}`,guide.vocabulary&&`Preferred vocabulary: ${guide.vocabulary}`,guide.avoid&&`Vocabulary to avoid: ${guide.avoid}`,guide.artDirection&&`Art direction: ${guide.artDirection}`,guide.series&&`Series convention: ${guide.series}`].filter(Boolean).join('\n\n');}
function stylePreview(book,resource,options={}){
 if(options.applyTypography!==undefined&&typeof options.applyTypography!=='boolean')throw fail('Choose whether to apply typography.');
 const guide=validatePublisherStyle(resource.guide),applyTypography=options.applyTypography===true,editorial=createEditorialDraft(book),before=editorial.sourcePacket.houseStyle||'',after=styleContext(guide);
 let storyTextLayers=0,changedTextLayers=0,lockedTextLayers=0;const affectedScenes=[],missingStoryScenes=[];
 book.scenes.forEach((scene,index)=>{
  const design=validateDesign(scene.design),story=design.layers.find(l=>l.id==='story'&&l.kind==='text');
  if(!story){missingStoryScenes.push(index+1);return;}storyTextLayers++;
  if(!applyTypography||Object.entries(guide.typography).every(([k,v])=>story[k]===v))return;
  const groupLocked=story.groupId&&[design.image,...design.layers].some(l=>l.groupId===story.groupId&&l.locked);
  if(story.locked||groupLocked)lockedTextLayers++;
  changedTextLayers++;affectedScenes.push(index+1);
 });
 return {resourceId:resource.id,type:'style',name:resource.name,bookId:book.id,revision:book.revision,applyTypography,houseStyleBefore:before,houseStyleAfter:after,houseStyleChanged:before!==after,typography:guide.typography,storyTextLayers,changedTextLayers,lockedTextLayers,missingStoryScenes,affectedScenes,canApply:lockedTextLayers===0&&(before!==after||changedTextLayers>0)};
}
function templateDesign(source,target,sceneText){
 const design=validateDesign(source),available=target.layers.filter(l=>l.kind==='text'),used=new Set();
 for(const layer of design.layers.filter(l=>l.kind==='text')){
  const original=available.find(l=>l.id===layer.id&&!used.has(l.id))||(layer.id==='story'?null:available.find(l=>l.id!=='story'&&!used.has(l.id)));
  if(original){layer.text=original.text;used.add(original.id);}else layer.text=layer.id==='story'?sceneText:'';
 }
 // Preserve captions absent from the template; never import another book's prose.
 for(const layer of available.filter(l=>!used.has(l.id))){if(layer.id==='story'&&design.layers.some(l=>l.id==='story'))continue;const copy=structuredClone(layer);if(design.layers.some(l=>l.id===copy.id))copy.id='preserved-'+randomUUID();design.layers.push(copy);}
 return validateDesign(design);
}
export async function createResourceStore({directory,assets}){
 await mkdir(directory,{recursive:true});
 const file=(id,ext='.json')=>{if(!uuid.test(id))throw fail('Invalid resource ID.');return path.join(directory,id+ext);};
 const get=async id=>{let value;try{value=JSON.parse(await readFile(file(id),'utf8'));}catch(e){if(e.code==='ENOENT')throw fail('Resource not found.',404);throw e;}if(value.version!==1||value.id!==id||!['cast','template','style'].includes(value.type))throw fail('Invalid saved resource.');if(value.type==='style')value.guide=validatePublisherStyle(value.guide);return value;};
 return {
  async details(id){return summary(await get(id));},
  async createStyle(input){
   const guide=validatePublisherStyle(input),resource={version:1,id:randomUUID(),type:'style',name:guide.name,createdAt:new Date().toISOString(),guide};
   const target=file(resource.id),temp=target+'.tmp';await writeFile(temp,JSON.stringify(resource,null,2),{flag:'wx'});await rename(temp,target);return summary(resource);
  },
  async preview(book,id,options={}){const resource=await get(id);if(resource.type!=='style')throw fail('Preview is available for publisher style guides.');return stylePreview(book,resource,options);},
  async list(){const names=(await readdir(directory)).filter(n=>uuid.test(n.slice(0,-5))&&n.endsWith('.json'));const resources=await Promise.all(names.map(n=>get(n.slice(0,-5))));return resources.sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(summary);},
  async reference(id){const resource=await get(id);if(resource.type!=='cast')throw fail('This resource has no character reference.',404);return readFile(file(id,'.png'));},
  async create(type,book,name){
   if(!['cast','template'].includes(type)||!uuid.test(book.id)||!Number.isInteger(book.revision))throw fail('Invalid resource source.');
   const resource={version:1,id:randomUUID(),type,name:label(name),createdAt:new Date().toISOString(),sourceBookId:book.id,sourceRevision:book.revision};
   if(type==='cast'){
    if(!book.characterSheet||!pngName.test(book.characterSheet.file))throw fail('Create a character reference before saving a cast.');
    const bytes=png(await readFile(path.join(assets,book.characterSheet.file)));if(typeof book.characterGuide!=='string'||book.characterGuide.length>6000)throw fail('Invalid character guide.');
    resource.characterGuide=book.characterGuide;resource.characterSheet=structuredClone(book.characterSheet);resource.imageProvenance=book.provenance?.images||'Character reference source requires review';await writeFile(file(resource.id,'.png'),bytes,{flag:'wx'});
   }else{
    resource.format=normalizeBookFormat(book);resource.layout=book.layout||'facing';resource.designs=book.scenes.map(s=>{const d=validateDesign(s.design);for(const l of d.layers)if(l.kind==='text')l.text='';return d;});
    resource.fontPalette=[...new Set(resource.designs.flatMap(d=>d.layers.filter(l=>l.kind==='text').map(l=>l.font)))];resource.colors=[...new Set(resource.designs.flatMap(d=>[d.background,...d.layers.flatMap(l=>[l.fill,...(l.color?[l.color]:[])])]))];
   }
   const target=file(resource.id),temp=target+'.tmp';await writeFile(temp,JSON.stringify(resource,null,2),{flag:'wx'});await rename(temp,target);return summary(resource);
  },
  async apply(current,id,options={}){
   const resource=await get(id),book=structuredClone(current),date=new Date().toISOString();
   if(resource.type==='style'){
    const preview=stylePreview(book,resource,options);
    if(preview.lockedTextLayers)throw fail(`Typography would change ${preview.lockedTextLayers} locked story layer(s). Unlock the layers or apply writing and art direction only.`,409);
    if(!preview.canApply)throw fail('This book already matches the selected style settings.',409);
    const editorial=createEditorialDraft(book);editorial.sourcePacket.houseStyle=preview.houseStyleAfter;book.editorial=validateEditorial(editorial,book);
    if(preview.applyTypography)for(const scene of book.scenes){const story=scene.design.layers.find(l=>l.id==='story'&&l.kind==='text');if(story)Object.assign(story,preview.typography);scene.design=validateDesign(scene.design);}
   }else if(resource.type==='template'){
    if(resource.layout!==(book.layout||'facing')||resource.designs.length!==book.scenes.length)throw fail('This template uses a different page layout. Choose a template matching this book.',409);
    const designs=book.scenes.map((s,i)=>templateDesign(resizeDesign(resource.designs[i],resource.format||{trim:[8.5,8.5]},book).design,validateDesign(s.design),s.text));book.scenes.forEach((s,i)=>s.design=designs[i]);
   }else{
    const bytes=png(await readFile(file(id,'.png'))),name=book.id+'-characters-'+randomUUID()+'.png';await writeFile(path.join(assets,name),bytes,{flag:'wx'});
    if(book.characterSheet)(book.characterHistory??=[]).push(book.characterSheet);
    book.characterGuide=resource.characterGuide;book.characterSheet={...structuredClone(resource.characterSheet),file:name,url:'/assets/'+name,resourceId:id,derivedFrom:resource.characterSheet.file,createdAt:date};
    book.characterSheet=stampCharacterAsset(book,book.characterSheet,{operation:'uploaded'});
    book.provenance.images='Reused character reference: '+(resource.imageProvenance||'source requires review');
    for(const scene of book.scenes)if(scene.image)scene.image.needsReferenceReview=true;
   }
   book.revision++;book.updatedAt=date;book.checks={editorial:false,tradition:false,rights:false,metadata:false};(book.history??=[]).push({at:date,action:`${resource.type==='cast'?'Cast':resource.type==='style'?'Publisher style guide':'Page template'} applied: ${resource.name}; review marks reset`,resourceId:id,...(resource.type==='style'?{applyTypography:options.applyTypography===true}:{})});return book;
  }
 };
}
