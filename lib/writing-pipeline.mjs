import {createHash} from 'node:crypto';
import {writingMetrics} from '../public/writing-metrics.js';
import {sourceReferenceIssues} from './source-grounding.mjs';
import {normalizeSceneCount,sceneCountFor} from '../public/book-length.js';
import {normalizePromptPolicy} from '../public/prompt-registry.js';
import {writingQualitySnapshot} from '../public/writing-quality.js';

export {writingMetrics};
export const WRITING_RUBRIC=['sourceFidelity','causalFlow','characterAgency','readAloud','ageFit','pictureTextBalance'];
const text=(value,label,max)=>{if(typeof value!=='string'||!value.trim()||value.length>max)throw new Error(`Writing pipeline: ${label} must contain 1–${max} characters.`);return value.trim();};
const list=(value,label,max)=>{if(!Array.isArray(value)||value.length>max)throw new Error(`Writing pipeline: ${label} has too many entries.`);return value;};
const clone=value=>structuredClone(value);
const usage=value=>{const promptPolicy=normalizePromptPolicy(value?.promptPolicy);return {model:typeof value?.model==='string'?value.model:'',usage:value?.usage&&typeof value.usage==='object'?clone(value.usage):null,...(promptPolicy?{promptPolicy}:{})};};
export function writingContentHash(book){return createHash('sha256').update(JSON.stringify({title:book.title,age:book.age,style:book.style,collection:book.collection,storyId:book.storyId,reference:book.reference,scenes:(book.scenes||[]).map(s=>({index:s.index,text:s.text,art:s.art,source:s.source})),parentNote:book.parentNote,discussion:book.discussion,characterGuide:book.characterGuide,editorial:book.editorial,storyCraft:book.storyCraft,storyDirection:book.storyDirection,referenceStyle:book.referenceStyle})).digest('hex');}
export function validateWritingPlan(value,story,expectedCount,{checkSources=true}={}){
 const count=normalizeSceneCount(expectedCount);
 if(!value||typeof value!=='object')throw new Error('Writing pipeline: no story plan returned.');
 const plan={promise:text(value.promise,'story promise',1000),voice:text(value.voice,'voice',1000),emotionalArc:text(value.emotionalArc,'emotional arc',1500),endingPayoff:text(value.endingPayoff,'ending payoff',1000),sourceCautions:list(value.sourceCautions,'source cautions',12).map(x=>text(x,'source caution',1000))};
 if(!Array.isArray(value.scenes)||value.scenes.length!==count)throw new Error(`Writing pipeline: the plan needs exactly ${count} scene beats.`);
 plan.scenes=value.scenes.map((scene,i)=>{if(!scene||scene.index!==i+1)throw new Error(`Writing pipeline: plan scenes must be numbered 1–${count} in order.`);return {index:scene.index,source:text(scene.source,'source',300),event:text(scene.event,'source event',1000),change:text(scene.change,'scene change',800),emotion:text(scene.emotion,'emotional movement',500),pageTurn:text(scene.pageTurn,'page turn',500),pictureRole:text(scene.pictureRole,'picture role',800)};});
 // Historical job loading validates the stored shape without retroactively
 // enforcing source coverage added after that job was written. Every generation
 // path keeps the strict default before accepting or using a plan.
 const problems=checkSources?sourceReferenceIssues(story,plan.scenes):[];if(problems.length)throw new Error(problems.map(x=>x.message).join(' '));
 return {...plan,...usage(value)};
}
export function validateWritingCritique(value,book){
 const count=sceneCountFor(book);
 if(!value||typeof value!=='object')throw new Error('Writing pipeline: no critique returned.');
 const rubric={};for(const key of WRITING_RUBRIC){const row=value.rubric?.[key];if(!row||!['strong','needs_work','human_review'].includes(row.rating))throw new Error('Writing pipeline: incomplete editorial rubric.');rubric[key]={rating:row.rating,evidence:text(row.evidence,key+' evidence',1500)};}
 const seen=new Set(),targets=list(value.targets,'revision targets',count).map(row=>{if(!row||!Number.isInteger(row.sceneIndex)||row.sceneIndex<1||row.sceneIndex>count||seen.has(row.sceneIndex))throw new Error(`Writing pipeline: revision targets must name distinct scenes 1–${count}.`);seen.add(row.sceneIndex);return {sceneIndex:row.sceneIndex,reason:text(row.reason,'revision reason',1500),direction:text(row.direction,'revision direction',1800)};});
 return {summary:text(value.summary,'critique summary',2400),rubric,targets,factsToVerify:list(value.factsToVerify,'source questions',20).map(x=>text(x,'source question',1500)),inputHash:writingContentHash(book),inputScenes:book.scenes.map(({index,text,art,source})=>({index,text,art,source})),metrics:writingMetrics(book),quality:writingQualitySnapshot(book),...usage(value)};
}
export function createWritingDraftRecord(plan,generated){
 const draft={scenes:generated.scenes.map((s,i)=>({index:i+1,text:s.text,art:s.art,source:s.source})),parentNote:generated.parentNote,discussion:clone(generated.discussion),characterGuide:generated.characterGuide,description:generated.description,keywords:clone(generated.keywords),...usage(generated)};
 if(generated.qualityContext)draft.quality=writingQualitySnapshot({...generated.qualityContext,scenes:draft.scenes,storyCraft:generated.storyCraft,writingPipeline:{plan}});
 return {version:1,mode:'polished',stage:'drafted',plan:clone(plan),draft,critique:null,revision:null,notice:'AI planning and editorial proposals, not source, literary or publication certification.'};
}
export function recordWritingCritique(book,result){
 if(book.writingPipeline?.mode!=='polished')throw new Error('Writing pipeline: this book has no connected drafting record.');
 const critique=validateWritingCritique(result,book);
 return {...clone(book.writingPipeline),stage:'critiqued',critique,revision:null};
}
export function revisionTargets(book){
 const critique=book.writingPipeline?.critique;
 if(!critique||critique.inputHash!==writingContentHash(book))throw new Error('Writing pipeline: the manuscript changed after critique. Review the current manuscript before revising it.');
 const targets=new Map(critique.targets.map(row=>[row.sceneIndex,{...row}]));
 for(const duplicate of writingMetrics(book).exactDuplicates)for(const index of duplicate.scenes.slice(1))if(!targets.has(index))targets.set(index,{sceneIndex:index,reason:'This entire scene repeats another scene.',direction:'Use its own planned source event and change to produce a distinct scene. Do not invent events merely to vary the words.'});
 // A final restrained copy-edit pass is still requested when the critique found no
 // targeted issue. It may return no changes; no automatic retry follows it.
 return [...targets.values()].sort((a,b)=>a.sceneIndex-b.sceneIndex);
}
export function validateWritingRevision(value,book){
 const count=sceneCountFor(book),targets=revisionTargets(book),allowed=new Set(targets.map(x=>x.sceneIndex));
 if(!value||typeof value!=='object')throw new Error('Writing pipeline: no revision returned.');
 const seen=new Set(),scenes=list(value.scenes,'scene revisions',count).map(row=>{
  if(!row||!Number.isInteger(row.index)||row.index<1||row.index>count||seen.has(row.index)||(allowed.size&&!allowed.has(row.index)))throw new Error('Writing pipeline: the revision changed a scene outside its agreed targets.');
  seen.add(row.index);return {index:row.index,text:text(row.text,'revised prose',2400),art:text(row.art,'revised art brief',2400),source:text(row.source,'revised source',300),reason:text(row.reason,'change explanation',1000)};
 });
 const problems=sourceReferenceIssues(book,scenes);if(problems.length)throw new Error(problems.map(x=>x.message).join(' '));
 const proposed={...book,scenes:book.scenes.map(s=>({...s,...scenes.find(p=>p.index===s.index)}))},afterMetrics=writingMetrics(proposed);
 if(afterMetrics.exactDuplicates.length)throw new Error('Writing pipeline: complete duplicate scenes remain after revision. No illustrations were requested; review the saved draft before retrying.');
 return {summary:text(value.summary,'revision summary',2400),scenes,inputHash:writingContentHash(book),beforeMetrics:writingMetrics(book),afterMetrics,beforeQuality:writingQualitySnapshot(book),afterQuality:writingQualitySnapshot(proposed),...usage(value)};
}
export function applyWritingRevision(book,result){
 const revision=validateWritingRevision(result,book),next=clone(book),before=[];
 for(const patch of revision.scenes){const scene=next.scenes.find(s=>s.index===patch.index);if(scene.image)throw new Error('Writing pipeline: generated artwork already exists. Use an explicit rewrite proposal instead.');if(scene.design.layers.some(layer=>layer.id==='story'&&layer.locked))throw new Error('Writing pipeline: a story text layer is locked.');before.push({index:scene.index,text:scene.text,art:scene.art,source:scene.source});Object.assign(scene,{text:patch.text,art:patch.art,source:patch.source});for(const layer of scene.design.layers)if(layer.id==='story')layer.text=patch.text;}
 next.writingPipeline={...clone(book.writingPipeline),stage:'revised',revision:{...revision,previousScenes:before},completedAt:new Date().toISOString()};
 next.checks={editorial:false,tradition:false,rights:false,metadata:false};
 return next;
}
