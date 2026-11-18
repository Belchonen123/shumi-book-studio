import {sceneCountFor,defaultPhysicalPageCount} from './book-length.js';
import {resizeDesign} from './book-format.js';
export const layoutChoices=[
 {id:'facing',label:'Facing text + art',pages:32,description:'Story text on the left; its illustration on the right.'},
 {id:'overlay',label:'Artwork on every story page',pages:24,description:'Consecutive illustrated story pages with editable text over the art.'},
 {id:'single',label:'Single-sided story pages',pages:32,description:'Illustration and editable text, followed by a blank reverse.'}
];
const storyGeometry=(layout,book)=>resizeDesign({layers:[{x:54,y:layout==='facing'?160:400,w:504,h:layout==='facing'?290:155}]},{trim:[8.5,8.5]},book).design.layers[0];

export function planLayoutChange(book,target){
 const choice=layoutChoices.find(choice=>choice.id===target);
 if(!choice)throw new Error('Choose a supported book layout.');
 const pages=Array.isArray(book.pageSequence)?book.pageSequence.length:defaultPhysicalPageCount(target,sceneCountFor(book)),changes=[],blockers=[];
 if(book.layout===target)return {layout:target,pages,changes,blockers};
 const oldGeometry=storyGeometry(book.layout,book),newGeometry=storyGeometry(target,book);
 book.scenes.forEach((scene,sceneIndex)=>scene.design.layers.forEach(layer=>{
  const side=target==='facing'?(layer.id==='story'?'text':layer.side):'art';
  const useDefault=layer.id==='story'&&Object.entries(oldGeometry).every(([key,value])=>Math.abs(layer[key]-value)<.00001);
  const geometry=useDefault?newGeometry:{};
  const defaultBackdrop=useDefault&&layer.kind==='text'&&layer.fill==='#fffdf7'&&layer.color==='#253d34'&&layer.opacity===1&&layer.rotation===0&&layer.fillOpacity===(book.layout==='facing'?0:.88);
  const appearance=defaultBackdrop?{fillOpacity:target==='facing'?0:.88}:{};
  if(layer.side===side&&Object.entries({...geometry,...appearance}).every(([key,value])=>layer[key]===value))return;
  const change={sceneIndex,layerId:layer.id,side,geometry,appearance};changes.push(change);
  if(layer.locked)blockers.push({scene:sceneIndex+1,layer:layer.id==='story'?'Story text':layer.kind==='text'?(layer.text.slice(0,30)||'Text layer'):layer.kind});
 }));
 book.scenes.forEach((scene,sceneIndex)=>{
  const entries=[{id:'image',layer:scene.design.image,side:'art'},...scene.design.layers.map(layer=>({id:layer.id,layer,side:changes.find(change=>change.sceneIndex===sceneIndex&&change.layerId===layer.id)?.side||layer.side}))],groups=new Map();
  for(const entry of entries)if(entry.layer.groupId){if(!groups.has(entry.layer.groupId))groups.set(entry.layer.groupId,[]);groups.get(entry.layer.groupId).push(entry);}
  for(const members of groups.values())if(new Set(members.map(entry=>entry.side)).size>1)for(const {id,layer}of members)if(layer.locked){const label=id==='image'?'Scene artwork':id==='story'?'Story text':layer.kind==='text'?(layer.text.slice(0,30)||'Text layer'):layer.kind;if(!blockers.some(item=>item.scene===sceneIndex+1&&item.layer===label))blockers.push({scene:sceneIndex+1,layer:label});}
 });
 return {layout:target,pages,changes,blockers};
}

/** A reversible local draft transformation. No image data, story copy or source reference changes. */
export function applyLayoutPreset(book,target,{preview=false}={}){
 const plan=planLayoutChange(book,target);
 if(plan.blockers.length&&!preview)throw new Error('Unlock the affected layers before changing this layout.');
 const result=structuredClone(book);result.layout=target;result.format.pages=plan.pages;
 for(const change of plan.changes){
  const layer=result.scenes[change.sceneIndex].design.layers.find(layer=>layer.id===change.layerId);
  Object.assign(layer,{side:change.side},change.geometry,change.appearance);
 }
 // Layout changes can place former group members on different physical pages.
 // Remove only that grouping metadata; keep every layer and its individual geometry.
 for(const scene of result.scenes){
  const entries=[{layer:scene.design.image,side:'art'},...scene.design.layers.map(layer=>({layer,side:layer.side}))],sides=new Map();
  for(const entry of entries)if(entry.layer.groupId){if(!sides.has(entry.layer.groupId))sides.set(entry.layer.groupId,new Set());sides.get(entry.layer.groupId).add(entry.side);}
  for(const {layer}of entries)if(layer.groupId&&sides.get(layer.groupId).size>1)delete layer.groupId;
 }
 if(book.layout!==target)result.checks=Object.fromEntries(Object.keys(result.checks||{}).map(key=>[key,false]));
 return result;
}
