const randomUUID=()=>crypto.randomUUID();
import { catalog, collections } from './catalog.mjs';
import {defaultDesign,layouts} from './design.mjs';
export const styles = ['Soft watercolor','Paper collage','Warm gouache'];
export function options(input) {
 const story=catalog.find(s=>s.id===input.storyId);
 if(!story) throw new Error('Choose a story from the catalogue.');
 if(!['3-5','5-7'].includes(input.age)) throw new Error('Choose age 3-5 or 5-7.');
 if(!styles.includes(input.style)) throw new Error('Choose a supported illustration style.');
 if(!['outline','ai'].includes(input.mode)) throw new Error('Choose outline or AI generation.');
 const title=String(input.title||story.title).trim();
 if(title.length<3||title.length>100) throw new Error('Use a title between 3 and 100 characters.');
 const layout=input.layout||'facing';if(!layouts[layout])throw new Error('Choose a supported layout.');
 return {story,age:input.age,style:input.style,mode:input.mode,title,layout};
}
export function makeBook(o,generated) {
 const now=new Date().toISOString();
 const scenes=generated?.scenes || Array.from({length:12},(_,i)=>({text:'Outline: '+o.story.beats[Math.min(7,Math.floor(i*8/12))]+'.',art:'Illustrate '+o.story.beats[Math.min(7,Math.floor(i*8/12))].toLowerCase()+'.',source:o.story.reference}));
 if(scenes.length!==12||scenes.some(s=>typeof s.text!=='string'||!s.text.trim()||s.text.length>2400||typeof s.art!=='string'||!s.art.trim()||s.art.length>2400||typeof s.source!=='string')) throw new Error('The response did not contain 12 valid scenes. Nothing was saved.');
 const book={id:randomUUID(),revision:1,createdAt:now,updatedAt:now,title:o.title,collection:o.story.collection,storyId:o.story.id,reference:o.story.reference,theme:o.story.theme,age:o.age,style:o.style,mode:o.mode,format:{trim:[8.5,8.5],pages:32,ink:'premium color',paper:'white',bleed:false},scenes:scenes.map((s,i)=>({...s,index:i+1,image:null})),parentNote:generated?.parentNote||o.story.editorNote,discussion:generated?.discussion||['What did you notice?','Who showed care?','What could we do together?'],characterGuide:generated?.characterGuide||'Character design not created. Keep clothing, faces, ages and colors consistent across scenes.',metadata:{author:'',imprint:'',description:generated?.description||`An illustrated retelling of ${o.story.reference} about ${o.story.theme.toLowerCase()}.`,keywords:generated?.keywords||[],series:collections[o.story.collection].series,language:'English'},provenance:{text:o.mode==='ai'?'AI-generated manuscript':'AI-authored planning outline',images:'Not generated',translation:'None',rights:'Pending editorial and rights review'},checks:{editorial:false,tradition:false,rights:false,metadata:false},history:[{at:now,action:o.mode==='ai'?'AI manuscript created':'Planning outline assembled'}]};
 book.layout=o.layout;book.format.pages=o.layout==='overlay'?24:32;
 book.scenes.forEach(s=>s.design=defaultDesign(s.text,o.layout));
 book.characterSheet=null;
 return book;
}
export async function textHash(book){const bytes=new TextEncoder().encode(JSON.stringify([book.title,book.scenes.map(s=>[s.text,s.art,s.source]),book.parentNote,book.metadata]));const digest=await crypto.subtle.digest('SHA-256',bytes);return [...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join('');}
export function preflight(book) {
 const wordCount=book.scenes.reduce((n,s)=>n+s.text.trim().split(/\s+/).length,0);
 const illustrated=book.scenes.filter(s=>s.image).length;
 const checks=[
  {label:`${book.format.pages}-page paperback plan`,status:'pass',detail:'8.5 x 8.5 in, premium color, white paper, no bleed.'},
  {label:'Manuscript',status:book.mode==='ai'?'pass':'blocked',detail:book.mode==='ai'?`${wordCount} story words; reading level still needs editorial review.`:'Planning outline only. Generate or write a full manuscript.'},
  {label:'Illustrations',status:illustrated===12?'review':'blocked',detail:`${illustrated}/12 concepts generated. All artwork needs continuity, rights and print-resolution review.`},
  {label:'Character reference',status:book.characterSheet?'pass':'blocked',detail:book.characterSheet?'Reference sheet saved; each generated scene records its reference asset.':'Generate the reference sheet before illustrating scenes.'},
  {label:'Effective image resolution',status:book.scenes.every(s=>s.image&&Math.min(s.image.width/(s.design.image.w/72),s.image.height/(s.design.image.h/72))>=300)?'pass':'blocked',detail:'Every image must reach 300 pixels per placed inch. Upscaling alone is not evidence of detail.'},
  {label:'Character reference consistency',status:book.characterSheet&&book.scenes.filter(s=>s.image).every(s=>s.image.reference===book.characterSheet.file)?'pass':'review',detail:'Regenerating the reference leaves earlier page images linked to their previous reference.'},
  {label:'Cover wrap',status:'blocked',detail:'Final front, spine, back and barcode layout still required.'},
  ...Object.entries(book.checks).map(([key,done])=>({label:{editorial:'Read-aloud editorial review',tradition:'Tradition review',rights:'Rights and AI disclosure review',metadata:'Metadata review'}[key],status:done?'recorded':'review',detail:done?'User marked reviewed for this revision.':'Human review required.'})),
  {label:'KDP preview and physical proof',status:'blocked',detail:'Not performed. Review export is not an upload-ready publication.'}
 ];
 return {wordCount,illustrated,canPublish:false,checks};
}
export function economics(price,printCost=4.20,production=400,ads=0) {
 if(![price,printCost,production,ads].every(Number.isFinite)||price<0||printCost<0||production<0||ads<0) throw new Error('Use non-negative numbers.');
 const rate=price>=9.99?.6:.5, royalty=price*rate-printCost, contribution=royalty-ads;
 return {rate,royalty,contribution,breakEven:contribution>0?Math.ceil(production/contribution):null};
}
