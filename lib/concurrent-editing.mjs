import {isDeepStrictEqual as equal} from 'node:util';
import {pageSequence} from '../public/page-sequence.js';

const fail=message=>Object.assign(new Error(message),{status:409});
const editable=book=>({title:book.title,layout:book.layout,format:book.format,referenceStyle:book.referenceStyle,editorial:book.editorial,coverDesign:book.coverDesign,pageSequence:book.pageSequence,metadata:book.metadata,characterGuide:book.characterGuide,parentNote:book.parentNote,discussion:book.discussion,scenes:book.scenes.map(({index,text,art,source,design})=>({index,text,art,source,design}))});

/** A stale editor may follow newly saved production images, never another editor's changes. */
export function canRebaseArtwork(base,current){
 if(base.id!==current.id||base.revision>=current.revision||!equal(editable(base),editable(current))||!equal(base.characterSheet,current.characterSheet))return false;
 const prior=base.productionSteps||[],steps=current.productionSteps||[],added=steps.slice(prior.length);
 if(!equal(prior,steps.slice(0,prior.length))||added.length!==current.revision-base.revision||added.some(step=>step.kind!=='illustration'))return false;
 return base.scenes.every((scene,i)=>equal(scene.image,current.scenes[i].image)||(!scene.image&&current.scenes[i].image&&added.some(step=>step.scene===scene.index)));
}

/** While production owns a book, only text and composition on illustrated scenes can change. */
export function assertCompletedPageEdits(before,after){
 const permitted=structuredClone(before),changedScenes=[];
 for(let i=0;i<before.scenes.length;i++){
  const old=before.scenes[i],next=after.scenes[i];
  if(old.image){permitted.scenes[i].text=next.text;permitted.scenes[i].design=next.design;if(old.text!==next.text||!equal(old.design,next.design))changedScenes.push(old.index);}
 }
 // Custom compositions keep their existing page order, sources and scene bindings.
 const oldPages=pageSequence(before),newPages=pageSequence(after);
 if(oldPages.length===newPages.length){
  const allowed=oldPages.map((page,i)=>{
   const next=newPages[i],scene=page.source==='scene'?before.scenes[page.scene-1]:null;
   if(page.id===next?.id&&scene?.image){const candidate={...page};if(next.design!==undefined)candidate.design=next.design;else delete candidate.design;return candidate;}
   return page;
  });
  if(equal(allowed,newPages))permitted.pageSequence=after.pageSequence;
 }
 if(!equal(editable(permitted),editable(after)))throw fail('While artwork is generating, edit text and layout on illustrated pages. Pause production before changing unfinished scenes, the cast, source references, print format or other book settings. Your draft is still protected.');
 return changedScenes;
}
