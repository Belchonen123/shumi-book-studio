import {physicalPages} from './page-model.js';
import {normalizeBookFormat,pageGeometry} from './book-format.js';
import {defaultCoverDesign} from './cover-model.js';

export const DEPENDENCY_VERSION=1;
const operations=new Set(['generated','uploaded','edited','adapted']);
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const text=value=>String(value??'');
const clone=value=>structuredClone(value);
const pick=(value,keys)=>Object.fromEntries(keys.map(key=>[key,value?.[key]??null]));
const canonical=value=>JSON.stringify(normalize(value));
function normalize(value){
 if(Array.isArray(value))return value.map(normalize);
 if(object(value))return Object.fromEntries(Object.keys(value).sort().filter(key=>value[key]!==undefined).map(key=>[key,normalize(value[key])]));
 return value===undefined?null:value;
}
const same=(a,b)=>canonical(a)===canonical(b);
function sceneAt(book,index){if(!Number.isInteger(index)||index<1||index>(book.scenes?.length||0))throw new Error('Choose an existing scene for dependency tracking.');return book.scenes[index-1];}
function assetIdentity(asset){return asset?{file:text(asset.file),...(asset.sha256?{sha256:text(asset.sha256)}:{})}:null;}
function safePages(book){try{return {pages:physicalPages(book),error:null};}catch(error){return {pages:[],error:'Page dependencies could not be read: '+error.message};}}
function visualStyle(book){return {style:book.referenceStyle?null:text(book.style),preset:book.referenceStyle?pick(book.referenceStyle,['id','version']):null,reference:book.referenceStyle?assetIdentity(book.styleReference):null};}
function sourceContext(book){const source=book.editorial?.sourcePacket;return {storyId:text(book.storyId),collection:text(book.collection),reference:text(book.reference),age:text(book.age),references:text(source?.references),sourceNotes:text(source?.sourceNotes).slice(0,2000),traditionGuardrails:text(source?.traditionGuardrails),houseStyle:text(source?.houseStyle)};}
function sceneDirection(book,index){const direction=book.editorial?.scenes?.find(value=>value.index===index);return {sourceSupport:text(direction?.sourceSupport),visualFocus:text(direction?.visualFocus),composition:text(direction?.composition),continuity:text(direction?.continuity),actionConsequence:text(direction?.actionConsequence)};}
function near(scene){return scene?{index:scene.index,text:text(scene.text).slice(0,1200),art:text(scene.art).slice(0,1200)}:null;}
function quietZones(scene){
 const frame=scene.design?.image||{x:0,y:0,w:612,h:612},zones=[];
 for(const layer of scene.design?.layers||[]){
  if(layer.kind!=='text'||layer.side!=='art'||layer.hidden||layer.opacity===0||!text(layer.text).trim())continue;
  const angle=(layer.rotation||0)*Math.PI/180,w=Math.abs(layer.w*Math.cos(angle))+Math.abs(layer.h*Math.sin(angle)),h=Math.abs(layer.w*Math.sin(angle))+Math.abs(layer.h*Math.cos(angle)),cx=layer.x+layer.w/2,cy=layer.y+layer.h/2;
  const left=Math.max(0,(cx-w/2-frame.x)/frame.w),top=Math.max(0,(cy-h/2-frame.y)/frame.h),right=Math.min(1,(cx+w/2-frame.x)/frame.w),bottom=Math.min(1,(cy+h/2-frame.y)/frame.h);
  if([left,top,right,bottom].every(Number.isFinite)&&left<right&&top<bottom)zones.push({left:Math.round(left*100),top:Math.round(top*100),right:Math.round(right*100),bottom:Math.round(bottom*100)});
 }
 return zones;
}

/** Saved input values, not similarity scores. They mirror the provider's current context inputs. */
export function dependencyInputSnapshot(book,{kind,sceneIndex}={}){
 const common={source:sourceContext(book),characters:text(book.characterGuide),style:visualStyle(book)};
 if(kind==='characters'){
  const limit=Math.min(640,Math.floor(12000/Math.max(1,book.scenes?.length||1)));
  return {...common,manuscript:(book.scenes||[]).map(scene=>({index:scene.index,source:scene.source,textExcerpt:text(scene.text).slice(0,limit)}))};
 }
 if(kind!=='scene')throw new Error('Choose characters or scene dependencies.');
 const scene=sceneAt(book,sceneIndex),format=normalizeBookFormat(book),geometry=pageGeometry(format);
 return {...common,reference:assetIdentity(book.characterSheet),narrative:{text:text(scene.text),source:text(scene.source)},brief:text(scene.art),
  neighbors:{previous:near(book.scenes[sceneIndex-2]),next:near(book.scenes[sceneIndex])},direction:sceneDirection(book,sceneIndex),
  format:{trim:format.trim,bleed:format.bleed,binding:format.binding,ink:format.ink,safe:geometry.safe},
  frame:pick(scene.design?.image||{x:0,y:0,w:geometry.width,h:geometry.height},['x','y','w','h']),quietZones:quietZones(scene)};
}
const inputKeys={characters:['source','characters','style','manuscript'],scene:['source','characters','style','reference','narrative','brief','neighbors','direction','format','frame','quietZones']};
const labels={source:'Source, age or publisher context changed',characters:'Character details changed',style:'Visual style or style reference changed',manuscript:'Saved manuscript context changed',reference:'Canonical character reference changed',narrative:'This scene’s text or source changed',brief:'Illustration brief changed',neighbors:'Adjacent scene context changed',direction:'Saved visual direction changed',format:'Print composition changed',frame:'Artwork frame changed',quietZones:'Editable text placement changed'};
function serializedInputs(book,options){return Object.fromEntries(Object.entries(dependencyInputSnapshot(book,options)).map(([key,value])=>[key,canonical(value)]));}

/** Malformed/old/imported records are unknown, never silently upgraded to current. */
export function validDependencyStamp(stamp,asset,kind,sceneIndex){
 if(!['characters','scene'].includes(kind)||typeof asset?.file!=='string'||asset.file.length>260)return false;
 if(!object(stamp)||stamp.version!==DEPENDENCY_VERSION||stamp.kind!==kind||!operations.has(stamp.operation)||stamp.assetFile!==asset?.file||!object(stamp.inputs)||!Array.isArray(stamp.inherited)||stamp.inherited.length>16)return false;
 if(kind==='scene'&&stamp.sceneIndex!==sceneIndex||kind==='characters'&&stamp.sceneIndex!==null)return false;
 if(typeof stamp.capturedAt!=='string'||!Number.isFinite(Date.parse(stamp.capturedAt)))return false;
 const expected=inputKeys[kind];if(!expected||Object.keys(stamp.inputs).length!==expected.length||expected.some(key=>typeof stamp.inputs[key]!=='string'||stamp.inputs[key].length>100000))return false;
 if(stamp.inherited.some(item=>!object(item)||!['stale','unknown'].includes(item.status)||typeof item.message!=='string'||item.message.length>1000))return false;
 if(stamp.requestPrompt!==undefined&&(typeof stamp.requestPrompt!=='string'||stamp.requestPrompt.length>40000))return false;
 if(stamp.requestOverrides!==undefined&&(!object(stamp.requestOverrides)||Object.keys(stamp.requestOverrides).some(key=>key!=='brief')||typeof stamp.requestOverrides.brief!=='string'||stamp.requestOverrides.brief.length>8000))return false;
 try{return canonical(stamp).length<=250000&&expected.every(key=>{JSON.parse(stamp.inputs[key]);return true;});}catch{return false;}
}

export function inspectAssetDependencies(book,asset,{kind,sceneIndex}={}){
 const base={kind,sceneIndex:kind==='scene'?sceneIndex:null,file:asset?.file||null,operation:asset?.dependencyStamp?.operation||null,reasons:[],changedInputs:[],upstreamReferenceReview:false};
 if(!asset)return {...base,status:'missing',reasons:[{code:'missing',message:kind==='characters'?'No character reference is attached.':'No illustration is attached.'}]};
 const stamp=asset.dependencyStamp;
 if(!validDependencyStamp(stamp,asset,kind,sceneIndex))return {...base,status:'unknown',reasons:[{code:'unknown',message:'This artwork has no compatible saved dependency record. Review it against the current story; its age or appearance does not prove freshness.'}]};
 let current;try{current=serializedInputs(book,{kind,sceneIndex});}catch(error){return {...base,status:'unknown',reasons:[{code:'invalid-context',message:'Current dependency inputs are incomplete: '+error.message}]};}
 const changedInputs=inputKeys[kind].filter(key=>stamp.inputs[key]!==current[key]);
 const reasons=changedInputs.map(code=>({code,message:labels[code]}));
 for(const inherited of stamp.inherited)reasons.push({code:'inherited-'+inherited.status,message:inherited.message});
 const status=changedInputs.length||stamp.inherited.some(item=>item.status==='stale')?'stale':stamp.inherited.length?'unknown':'current';
 return {...base,status,changedInputs,reasons,capturedAt:stamp.capturedAt};
}

/** Attach only after the exact operation succeeds, using its saved request book snapshot. */
export function stampAssetDependencies(book,asset,{kind,sceneIndex,operation='generated',at=new Date().toISOString(),requestPrompt,requestOverrides,parentAsset}={}){
 if(!asset?.file||!operations.has(operation))throw new Error('A saved asset and supported operation are required for dependency tracking.');
 const inputs=serializedInputs(book,{kind,sceneIndex}),inherited=[];
 if(operation==='edited'||operation==='adapted'&&parentAsset){
  const prior=parentAsset?inspectAssetDependencies(book,parentAsset,{kind,sceneIndex}):{status:'unknown'};
  if(prior.status!=='current')inherited.push({status:prior.status==='stale'?'stale':'unknown',message:prior.status==='stale'?'The source artwork already needed review before this edit. An edit alone does not establish that every earlier dependency change was resolved.':'The source artwork had unknown dependency history before this edit; review the inherited content.'});
 }
 const dependencyStamp={version:DEPENDENCY_VERSION,kind,sceneIndex:kind==='scene'?sceneIndex:null,operation,assetFile:asset.file,capturedAt:at,inputs,inherited,...(requestPrompt===undefined?{}:{requestPrompt}),...(requestOverrides===undefined?{}:{requestOverrides:clone(requestOverrides)})};
 if(!validDependencyStamp(dependencyStamp,asset,kind,sceneIndex))throw new Error('The dependency snapshot exceeds supported bounds or is invalid.');
 return {...asset,dependencyStamp};
}

function visibleImage(page){const design=page.scene?.design||page.design;return page.side==='art'&&design?.image&&!design.image.hidden&&design.image.opacity!==0;}
function sceneUsedByPage(page){return Number.isInteger(page.sceneIndex)?page.sceneIndex+1:page.imageScene||null;}
function coverScene(book){try{return (book.coverDesign||defaultCoverDesign(book)).image.scene;}catch{return null;}}
export function dependencyReport(book){
 const characters=inspectAssetDependencies(book,book.characterSheet,{kind:'characters'}),scenes=(book.scenes||[]).map((scene,index)=>inspectAssetDependencies(book,scene.image,{kind:'scene',sceneIndex:index+1}));
 // A manuscript-only reference warning must not blanket-invalidate otherwise unchanged scene inputs.
 for(const scene of scenes)scene.upstreamReferenceReview=Boolean(book.characterSheet&&characters.status!=='current');
 const graph=safePages(book),pages=graph.pages.map(page=>{
  const sceneIndex=visibleImage(page)?sceneUsedByPage(page):null,finding=sceneIndex?scenes[sceneIndex-1]:null;
  return {id:page.id,number:page.number,sceneIndex,status:finding?.status||'not-applicable',reasons:finding?.reasons||[],title:page.title||`Page ${page.number}`,tab:'design'};
 });
 const selected=coverScene(book),finding=scenes[selected-1],cover={sceneIndex:selected,status:finding?.status||'missing',reasons:finding?.reasons||[{code:'missing',message:'The cover has no selected scene artwork.'}],tab:'cover'};
 for(const scene of scenes){scene.pageIds=pages.filter(page=>page.sceneIndex===scene.sceneIndex).map(page=>page.id);scene.pageNumbers=pages.filter(page=>page.sceneIndex===scene.sceneIndex).map(page=>page.number);scene.usedOnCover=selected===scene.sceneIndex;}
 const summary=Object.fromEntries(['current','stale','unknown','missing'].map(status=>[status,scenes.filter(scene=>scene.status===status).length]));
 return {version:DEPENDENCY_VERSION,characters,scenes,pages,cover,summary,warnings:graph.error?[graph.error]:[],notice:'Current means the recorded inputs still match. It is not visual approval, source verification, print readiness or a reason to regenerate automatically.'};
}

function layoutValue(page){return {number:page.number,source:page.source,side:page.side,sceneIndex:page.sceneIndex,imageScene:page.imageScene,geometry:page.geometry,design:stripControls(page.scene?.design||page.design),layers:page.layers,footer:page.footer};}
function stripControls(value){if(Array.isArray(value))return value.map(stripControls);if(!object(value))return value;return Object.fromEntries(Object.entries(value).filter(([key])=>!['locked','aspectLocked','snapping','groupId'].includes(key)).map(([key,item])=>[key,stripControls(item)]));}

/** Pure before-save impact preview. Existing art and locks are never modified. */
export function compareBookDependencies(previous,next){
 const findings=[],changedFields=[],affected=new Set(),changedScenes=new Set();
 const add=(field,message,sceneIndex=null)=>{changedFields.push(field);findings.push({field,message,sceneIndex});if(sceneIndex)affected.add(sceneIndex);};
 let charactersAffected=false;
 try{const before=serializedInputs(previous,{kind:'characters'}),after=serializedInputs(next,{kind:'characters'});for(const key of inputKeys.characters)if(before[key]!==after[key]){charactersAffected=true;add('characters.'+key,labels[key]);}}catch{charactersAffected=true;add('characters.context','Character dependency context needs review.');}
 if(!same(assetIdentity(previous.characterSheet),assetIdentity(next.characterSheet))){charactersAffected=true;add('characters.asset','Selected character reference changed.');}
 for(let index=1;index<=Math.max(previous.scenes?.length||0,next.scenes?.length||0);index++){
  const old=previous.scenes?.[index-1],fresh=next.scenes?.[index-1];
  if(!old||!fresh){add(`scene.${index}`,fresh?'Scene added.':'Scene removed.',index);changedScenes.add(index);continue;}
  if(!same(pick(old,['text','art','source']),pick(fresh,['text','art','source'])))changedScenes.add(index);
  try{const before=serializedInputs(previous,{kind:'scene',sceneIndex:index}),after=serializedInputs(next,{kind:'scene',sceneIndex:index});for(const key of inputKeys.scene)if(before[key]!==after[key])add(`scene.${index}.${key}`,labels[key],index);}catch{add(`scene.${index}.context`,'Scene dependency context needs review.',index);}
  if(!same(assetIdentity(old.image),assetIdentity(fresh.image)))add(`scene.${index}.asset`,'Selected artwork changed.',index);
 }
 const beforeGraph=safePages(previous),afterGraph=safePages(next),beforePages=new Map(beforeGraph.pages.map(page=>[page.id,page])),affectedPages=new Set();
 for(const page of afterGraph.pages){
  const prior=beforePages.get(page.id),sceneIndex=sceneUsedByPage(page);
  if(!prior||!same(layoutValue(prior),layoutValue(page))||(visibleImage(page)&&affected.has(sceneIndex))||(page.source==='scene'&&changedScenes.has(sceneIndex)))affectedPages.add(page.id);
  beforePages.delete(page.id);
 }
 for(const id of beforePages.keys())affectedPages.add(id);
 const selected=coverScene(next),coverInputs=book=>({format:book.format,coverDesign:book.coverDesign||null,title:book.title,metadata:pick(book.metadata,['author','series','description'])});
 const coverAffected=!same(coverInputs(previous),coverInputs(next))||affected.has(selected);
 if(coverAffected)add('cover','Review the cover’s selected artwork, text and print geometry.');
 if(affectedPages.size)add('pages','Review changed page text, artwork placement, page order and print fit.');
 return {charactersAffected,changedFields:[...new Set(changedFields)],affectedSceneIndices:[...affected].sort((a,b)=>a-b),affectedPageIds:[...affectedPages],coverAffected,findings,warnings:[beforeGraph.error,afterGraph.error].filter(Boolean),report:dependencyReport(next),automaticRegeneration:false};
}

/** Filename-only relocation of verified package assets does not change their content. */
export function remapAssetDependencyStamp(asset,fileMap){
 const result=clone(asset),stamp=result?.dependencyStamp;if(!stamp)return result;
 const get=file=>fileMap instanceof Map?fileMap.get(file):fileMap?.[file];
 if(!validDependencyStamp(stamp,{file:stamp.assetFile},stamp.kind,stamp.sceneIndex)){delete result.dependencyStamp;return result;}
 const visit=value=>{if(Array.isArray(value))return value.map(visit);if(!object(value))return value;return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,key==='file'&&typeof item==='string'?get(item)||item:visit(item)]));};
 stamp.assetFile=get(stamp.assetFile)||stamp.assetFile;
 for(const [key,value]of Object.entries(stamp.inputs))stamp.inputs[key]=canonical(visit(JSON.parse(value)));
 return result;
}
