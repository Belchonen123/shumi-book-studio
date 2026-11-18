import {createHash,randomUUID} from 'node:crypto';
const fail=message=>Object.assign(new Error(message),{status:409});
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const otherContent=(book,index,kind)=>digest(book.scenes.filter(s=>s.index!==index).map(s=>kind==='text'?s.text:s.image?.file||null));
export function validateTakeRequest(book,input){
 if(!Number.isInteger(input.revision)||input.revision!==book.revision)throw fail('The book changed. Reopen it before creating an alternative.');
 if(!['text','image'].includes(input.kind)||!Number.isInteger(input.scene)||!book.scenes[input.scene-1])throw new Error('Choose a scene and text or illustration.');
 if(typeof input.instruction!=='string'||input.instruction.trim().length<3||input.instruction.length>1800)throw new Error('Describe the alternative in 3–1,800 characters.');
 const scene=book.scenes[input.scene-1];
 if(input.kind==='text'&&scene.design.layers.find(x=>x.id==='story')?.locked)throw fail('Unlock the story text before creating a text alternative.');
 if(input.kind==='image'&&scene.design.image.locked)throw fail('Unlock the artwork before creating an illustration alternative.');
 if(input.kind==='image'&&!book.characterSheet)throw new Error('Create or upload a character reference first.');
 return scene;
}
export function takeContext(book,sceneIndex,kind){
 const scene=book.scenes[sceneIndex-1];
 return digest({collection:book.collection,reference:book.reference,age:book.age,style:book.style,characterGuide:book.characterGuide,source:scene.source,art:scene.art,sceneIndex,kind,editorial:book.editorial,neighbors:book.scenes.filter(s=>Math.abs(s.index-sceneIndex)===1).map(s=>({text:s.text,art:s.art,source:s.source})),...(kind==='image'?{text:scene.text,referenceFile:book.characterSheet?.file,layout:book.layout,frame:scene.design.image,textZones:scene.design.layers.filter(l=>l.kind==='text'&&l.side==='art'&&!l.hidden&&l.opacity>0)}:{})});
}
const currentValue=(scene,kind)=>kind==='text'?scene.text:scene.image||null;
const fingerprint=(value,kind)=>kind==='text'?value:value?.file||null;
export function createTake(book,input,value,metadata={}){
 const scene=validateTakeRequest(book,input);
 if(input.kind==='text'&&(typeof value!=='string'||!value.trim()||value.length>2400))throw new Error('The text alternative was empty or too long.');
 if(input.kind==='image'&&(!value?.file||!value.url||!Number.isInteger(value.width)||!Number.isInteger(value.height)))throw new Error('The illustration alternative is invalid.');
 return {id:randomUUID(),bookId:book.id,revision:book.revision,scene:input.scene,kind:input.kind,instruction:input.instruction.trim(),context:takeContext(book,input.scene,input.kind),original:structuredClone(currentValue(scene,input.kind)),originalProvenance:structuredClone(book.provenance),otherContent:otherContent(book,input.scene,input.kind),value:structuredClone(value),model:metadata.model||value?.model||'',usage:metadata.usage,createdAt:new Date().toISOString()};
}
export function takeCanApply(book,take,records){
 const scene=book.scenes[take.scene-1];if(!scene||take.bookId!==book.id||take.context!==takeContext(book,take.scene,take.kind))return false;
 const current=fingerprint(currentValue(scene,take.kind),take.kind),known=records.filter(r=>r.bookId===take.bookId&&r.kind===take.kind&&r.scene===take.scene&&r.context===take.context);
 return known.some(r=>[r.original,r.value].some(v=>fingerprint(v,take.kind)===current));
}
export function summarizeTakes(book,records){return {bookId:book.id,revision:book.revision,takes:records.slice().reverse().map(t=>({...t,canApply:takeCanApply(book,t,records)}))};}
export function applyTake(book,records,takeId,input){
 if(input.revision!==book.revision)throw fail('The book changed. Reopen it before applying an alternative.');
 const take=records.find(x=>x.id===takeId);if(!take)throw new Error('Alternative not found.');
 if(!['original','candidate'].includes(input.choice))throw new Error('Choose the original or the alternative.');
 if(!takeCanApply(book,take,records))throw fail('The scene or its creative direction changed. Create a fresh alternative; your current edits were kept.');
 const next=structuredClone(book),scene=next.scenes[take.scene-1],value=structuredClone(input.choice==='original'?take.original:take.value);
 if(take.kind==='text'){
  const story=scene.design.layers.find(x=>x.id==='story');if(story?.locked)throw fail('Unlock the story text before applying an alternative.');
  scene.text=value;if(story)story.text=value;
 }else{
  if(scene.design.image.locked)throw fail('Unlock the artwork before applying an alternative.');
  if(!value)throw new Error('This scene had no original illustration to restore.');
  if(scene.image&&scene.image.file!==value.file)(scene.imageHistory??=[]).push(scene.image);
  scene.image=value;
 }
 const provenanceKey=take.kind==='text'?'text':'images',generatedLabel=take.kind==='text'?'AI-generated / editor-revised text':'AI-generated / AI-edited artwork';
 if(input.choice==='candidate')next.provenance[provenanceKey]=generatedLabel;
 else if(take.originalProvenance?.[provenanceKey]&&take.otherContent===otherContent(next,take.scene,take.kind)&&[generatedLabel,take.originalProvenance[provenanceKey]].includes(next.provenance[provenanceKey]))next.provenance[provenanceKey]=take.originalProvenance[provenanceKey];
 next.revision++;next.updatedAt=new Date().toISOString();next.checks={editorial:false,tradition:false,rights:false,metadata:false};
 next.history.push({at:next.updatedAt,action:`Scene ${take.scene} ${take.kind} ${input.choice==='original'?'original restored':'alternative chosen'}; other takes retained locally`});
 return next;
}
