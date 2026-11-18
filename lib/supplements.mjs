/** Optional manuscript-supplement updates shared by local and hosted saves. */
export function supplementsForSave(input,current){
 const text=(value,max,label)=>{
  if(typeof value!=='string'||!value.trim()||value.length>max)throw new Error(label+' must contain 1–'+max.toLocaleString('en-US')+' characters.');
  return value.replace(/\r\n/g,'\n');
 };
 const parentNote=input.parentNote===undefined?current.parentNote:text(input.parentNote,6000,'Caregiver note');
 let discussion=current.discussion;
 if(input.discussion!==undefined){
  if(!Array.isArray(input.discussion)||input.discussion.length!==3)throw new Error('Include exactly three discussion questions.');
  discussion=input.discussion.map((question,index)=>text(question,1000,'Discussion question '+(index+1)));
 }
 return {parentNote,discussion,changed:parentNote!==current.parentNote||JSON.stringify(discussion)!==JSON.stringify(current.discussion)};
}

/** A missing scene source keeps its saved label; supplied labels require human-verifiable text. */
export function sceneSourcesForSave(inputScenes,currentScenes){
 if(!Array.isArray(inputScenes)||inputScenes.length!==currentScenes.length)throw new Error('Include the saved scene list when updating source references.');
 const sources=inputScenes.map((scene,index)=>{
  if(scene.source===undefined)return currentScenes[index].source;
  if(typeof scene.source!=='string'||!scene.source.trim()||scene.source.length>300)throw new Error('Scene '+(index+1)+' source reference must contain 1–300 characters.');
  return scene.source.replace(/\r\n/g,'\n').trim();
 });
 return {sources,changed:sources.some((source,index)=>source!==currentScenes[index].source)};
}
