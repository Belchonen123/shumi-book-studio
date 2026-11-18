const randomUUID=()=>crypto.randomUUID();
import { catalog, collections } from './catalog.mjs';
import {defaultDesign,layouts,validateDesign} from './design.mjs';
import {coverPlan,coverIssues,defaultCoverDesign} from '../public/cover-model.js';
import {validateCoverDesign} from './cover-design.mjs';
import {normalizeBookFormat,resizeDesign,printFormatIssues} from '../public/book-format.js';
import {structureForSave} from './book-structure.mjs';
import {physicalPages} from '../public/page-model.js';
import {normalizeReferenceStyle,referenceStyleDefinition,applyReferenceStyle} from '../public/reference-styles.js';
import {validateStoryDirection} from './story-direction.mjs';
import {normalizeSceneCount,sceneCountFor,defaultPhysicalPageCount} from '../public/book-length.js';
import {sourceReferenceIssues} from './source-grounding.mjs';
export const styles = ['Soft watercolor','Paper collage','Warm gouache'];
function optionalCredit(value,label){if(value===undefined)return '';if(typeof value!=='string'||value.length>120)throw new Error('Use up to 120 characters for '+label+'.');return value.trim();}
export const layoutForSave=structureForSave;
export function options(input) {
 const story=catalog.find(s=>s.id===input.storyId);
 if(!story) throw new Error('Choose a story from the catalogue.');
 if(!['3-5','5-7'].includes(input.age)) throw new Error('Choose age 3-5 or 5-7.');
 if(!styles.includes(input.style)) throw new Error('Choose a supported illustration style.');
 if(!['outline','ai'].includes(input.mode)) throw new Error('Choose outline or AI generation.');
 const title=String(input.title||story.title).trim();
 if(title.length<3||title.length>100) throw new Error('Use a title between 3 and 100 characters.');
 const referenceStyle=normalizeReferenceStyle(input.referenceStyle),layout=input.layout||(referenceStyle?'overlay':'facing');if(!layouts[layout])throw new Error('Choose a supported layout.');
 const sceneCount=normalizeSceneCount(input.sceneCount),format=normalizeBookFormat(input.format||(referenceStyle?referenceStyleDefinition(referenceStyle.id).defaultFormat:{}),{pages:defaultPhysicalPageCount(layout,sceneCount)});
 return {...(referenceStyle?{referenceStyle}:{}),sceneCount,format,story,age:input.age,style:input.style,mode:input.mode,title,layout,author:optionalCredit(input.author,'the author name'),imprint:optionalCredit(input.imprint,'the imprint'),storyDirection:validateStoryDirection(input.storyDirection)};
}
export function makeBook(o,generated) {
 const now=new Date().toISOString(),sceneCount=sceneCountFor(o),beatAt=i=>o.story.beats[Math.min(o.story.beats.length-1,Math.floor(i*o.story.beats.length/sceneCount))];
 const scenes=generated?.scenes || Array.from({length:sceneCount},(_,i)=>({text:'Outline: '+beatAt(i)+'.',art:'Illustrate '+beatAt(i).toLowerCase()+'.',source:o.story.reference}));
 if(!Array.isArray(scenes)||scenes.length!==sceneCount||scenes.some(s=>!s||typeof s.text!=='string'||!s.text.trim()||s.text.length>2400||typeof s.art!=='string'||!s.art.trim()||s.art.length>2400||typeof s.source!=='string')) throw new Error(`The response did not contain ${sceneCount} valid scenes. Nothing was saved.`);
 const book={id:randomUUID(),revision:1,createdAt:now,updatedAt:now,title:o.title,collection:o.story.collection,storyId:o.story.id,reference:o.story.reference,theme:o.story.theme,age:o.age,style:o.style,mode:o.mode,format:{trim:[8.5,8.5],pages:32,ink:'premium color',paper:'white',bleed:false},scenes:scenes.map((s,i)=>({...s,index:i+1,image:null})),parentNote:generated?.parentNote||o.story.editorNote,discussion:generated?.discussion||['What did you notice?','Who showed care?','What could we do together?'],characterGuide:generated?.characterGuide||'Character design not created. Keep clothing, faces, ages and colors consistent across scenes.',metadata:{author:o.author||'',imprint:o.imprint||'',description:generated?.description||`An illustrated retelling of ${o.story.reference} about ${o.story.theme.toLowerCase()}.`,keywords:generated?.keywords||[],series:collections[o.story.collection].series,language:'English'},provenance:{text:o.mode==='ai'?'AI-generated manuscript':'AI-authored planning outline',images:'Not generated',translation:'None',rights:'Pending editorial and rights review'},checks:{editorial:false,tradition:false,rights:false,metadata:false},history:[{at:now,action:o.mode==='ai'?'AI manuscript created':'Planning outline assembled'}]};
 book.sceneCount=sceneCount;book.layout=o.layout;book.format=normalizeBookFormat(o.format||book.format,{pages:defaultPhysicalPageCount(o.layout,sceneCount)});
 book.scenes.forEach(s=>s.design=validateDesign(resizeDesign(defaultDesign(s.text,o.layout),{trim:[8.5,8.5]},book.format).design));
 book.characterSheet=null;
 if(o.storyDirection)book.storyDirection=validateStoryDirection(o.storyDirection);
 if(generated?.storyCraft)book.storyCraft=structuredClone(generated.storyCraft);
 return o.referenceStyle?applyReferenceStyle(book,o.referenceStyle.id,{...o.referenceStyle}):book;
}
export async function textHash(book){const bytes=new TextEncoder().encode(JSON.stringify([book.title,book.scenes.map(s=>[s.text,s.art,s.source]),book.parentNote,book.metadata]));const digest=await crypto.subtle.digest('SHA-256',bytes);return [...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join('');}
function coverPreflight(book){
 const label='Cover wrap',issues=[];let plan;
 try{
  const coverDesign=validateCoverDesign(book.coverDesign||defaultCoverDesign(book),book),checked={...book,coverDesign};plan=coverPlan(checked);
  issues.push(...printFormatIssues(checked),...coverIssues(checked));
  const asset=plan.image.asset;
  if(asset&&(![asset.width,asset.height].every(value=>Number.isInteger(value)&&value>0)||typeof asset.file!=='string'||!asset.file.trim()))issues.push('Cover artwork has incomplete source-file or pixel-dimension metadata.');
  if(!String(book.metadata?.author||'').trim())issues.push('Cover author name is missing.');
  if(!String(plan.layers.find(layer=>layer.id==='cover-title')?.text||'').trim())issues.push('Cover title text is missing.');
 }catch{issues.push('Cover design is invalid. Open the cover designer and correct its geometry or settings.');}
 return {label,status:issues.length?'blocked':'review',detail:issues.length?[...new Set(issues)].join(' '):`Cover plan prepared: ${(plan.width/72).toFixed(3)} × ${(plan.height/72).toFixed(3)} inches, including bleed and spine. Design bounds, barcode clearance and recorded artwork resolution checks pass. Export still checks actual image files and text fit; verify the KDP cover template and physical proof.`};
}
export function preflight(book) {
 const wordCount=book.scenes.reduce((n,s)=>n+s.text.trim().split(/\s+/).length,0);
 const illustrated=book.scenes.filter(s=>s.image).length,sceneCount=sceneCountFor(book),formatIssues=printFormatIssues(book),sourceIssues=sourceReferenceIssues(book,book.scenes);
 let placements=[];try{placements=physicalPages(book).filter(p=>p.scene&&p.side==='art'||p.design&&!p.design.image.hidden).map(p=>({asset:p.scene?.image||p.image,frame:(p.scene?.design||p.design).image}));}catch{formatIssues.push('The physical page sequence is invalid.');}
 const imageResolutionValid=placements.every(({asset,frame})=>asset&&!frame.hidden&&frame.opacity>0&&[asset.width,asset.height].every(n=>Number.isInteger(n)&&n>0)&&Math.min(asset.width/(frame.w/72),asset.height/(frame.h/72))>=300);
 const checks=[
  {label:`${book.format.pages}-page ${book.format.binding||'paperback'} plan`,status:formatIssues.length?'blocked':'pass',detail:formatIssues.length?formatIssues.join(' '):`${book.format.trim.join(' × ')} in, ${book.format.ink}, ${book.format.paper} paper, ${book.format.bleed?'with bleed':'no bleed'}.`},
  {label:'Manuscript',status:book.mode==='ai'?'pass':'blocked',detail:book.mode==='ai'?`${wordCount} story words; reading level still needs editorial review.`:'Planning outline only. Generate or write a full manuscript.'},
  {label:'Source passage references',status:sourceIssues.length?'blocked':'review',detail:sourceIssues.length?sourceIssues.map(issue=>issue.message).join(' '):'No known citation-range issues were detected by the available source checks. Source facts, tradition and unsupported references still need human review.'},
  {label:'Illustrations',status:illustrated===sceneCount?'review':'blocked',detail:`${illustrated}/${sceneCount} concepts generated. All artwork needs continuity, rights and print-resolution review.`},
  {label:'Character reference',status:book.characterSheet?'pass':'blocked',detail:book.characterSheet?'Reference sheet saved; each generated scene records its reference asset.':'Generate the reference sheet before illustrating scenes.'},
  {label:'Effective image resolution',status:imageResolutionValid?'pass':'blocked',detail:`${placements.length} image placements checked in the actual physical page sequence, including page overrides. Every placed image must reach 300 pixels per inch. Upscaling alone is not evidence of detail.`},
  {label:'Character reference consistency',status:book.characterSheet&&book.scenes.filter(s=>s.image).every(s=>s.image.reference===book.characterSheet.file)?'pass':'review',detail:'Regenerating the reference leaves earlier page images linked to their previous reference.'},
  coverPreflight(book),
  ...Object.entries(book.checks).map(([key,done])=>({label:{editorial:'Read-aloud editorial review',tradition:'Tradition review',rights:'Rights and AI disclosure review',metadata:'Metadata review'}[key],status:done?'recorded':'review',detail:done?'User marked reviewed for this revision.':'Human review required.'})),
  {label:'KDP preview and physical proof',status:'blocked',detail:'Not performed. Review export is not an upload-ready publication.'}
 ];
 return {wordCount,illustrated,canPublish:false,checks};
}
export {economics} from '../public/economics.js';
