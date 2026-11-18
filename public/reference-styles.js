import {sceneCountFor} from './book-length.js';
import {pageGeometry} from './book-format.js';
import {applyLayoutPreset} from './layout-presets.js';
import {physicalPages} from './page-model.js';

const clone=value=>structuredClone(value);
const round=value=>Math.round(value*1000)/1000;
const sourcePanels={
 bottom:{x:25,y:584,w:670,h:112},
 'bottom-left':{x:20,y:592,w:335,h:104},
 top:{x:35,y:20,w:650,h:102},
 'top-right':{x:365,y:54,w:325,h:101},
 'bottom-right':{x:392,y:578,w:304,h:112},
 'top-left':{x:23,y:0,w:325,h:138},
 'bottom-tall':{x:25,y:556,w:670,h:140}
};
const alternating=['bottom','bottom','bottom-left','bottom','top-right','bottom','bottom-left','top-left','bottom','bottom-right','top','bottom-tall'];
const definition={
 id:'playground-picturebook',version:1,name:'Playground picture-book style',
 description:'Full-page illustrations, dark teal sans-serif type and editable cream caption panels, measured from your example PDF.',
 source:{filename:'David and the Giant Playground Challenge - Text Edits Applied.pdf',pages:29,storyPages:28,width:720,height:720,trimInches:[10,10],font:'DejaVu Sans',bodySize:20,bodyRange:[16.5,20],titleSize:30,subtitleSize:14,textColor:'#173b45',panelFill:'#fffbef',panelRadius:15,folio:{fontSize:8,center:[706,710],discRadius:8,safeForKdp:false},measurementNote:'Panel geometry, type sizes and colors were extracted from the PDF. The source is 10 inches square; its width, odd page count and edge-near folios are not a KDP paperback specification.'},
 defaultFormat:{trim:[8.5,8.5],ink:'premium color',paper:'white',bleed:true,binding:'paperback',market:'us'},
 typography:{font:'Source Sans 3',sourceFont:'DejaVu Sans',sourceSize:20,color:'#173b45',fill:'#fffbef',fillOpacity:.89,radius:15,padding:10,align:'center',fontNote:'Source Sans 3 is the bundled substitute for the source PDF’s DejaVu Sans. Text remains editable.'},
 panels:sourcePanels,
 variants:[{id:'full-image',label:'Full image + bottom caption',description:'Full-page artwork with a consistent cream caption panel along the bottom.'},{id:'alternating',label:'Alternating caption zones',description:'Full-page artwork with bottom, left and upper caption zones drawn from the measured reference.'}],
 artDirection:'Polished stylized 3D picture-book illustration with softly rounded forms, expressive faces and eyes, warm natural daylight, clean readable silhouettes, tactile clothing and materials, rich but balanced color, gentle depth and detailed environments. Frame each scene as a clear story moment, with quiet negative space behind its editable caption zone. Match the reference’s visual rendering, lighting, palette relationships and overall finish, while drawing the people, objects and setting required by this book’s manuscript.',
 guardrails:['The visual reference supplies rendering and layout guidance only; it does not supply this book’s plot, dialogue, character identity or historical setting.','Use the saved character reference as the authority for recurring faces, ages, clothing and proportions.','Keep the book’s source passages, collection, editorial boundaries and manuscript authoritative. Do not move a Bible story to a modern playground unless the publisher explicitly requested that adaptation.','Create artwork without lettering, printed captions, watermarks or baked-in cream caption panels. The studio places real editable text and panel layers separately.','AI-generated artwork can approximate the reference’s visual qualities; it is not a guaranteed exact replica.']
};

export function listReferenceStyles(){return [clone(definition)];}
export function referenceStyleDefinition(id){if(id!==definition.id)throw new Error('Choose a supported reference style.');return clone(definition);}
export function normalizeReferenceStyle(value){
 if(value===undefined||value===null||value==='')return null;
 if(typeof value==='string')value={id:value};
 if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Choose a valid reference style.');
 const spec=referenceStyleDefinition(value.id),variant=value.variant||'alternating';
 if(value.version!==undefined&&value.version!==spec.version||!spec.variants.some(item=>item.id===variant)||value.showPageNumbers!==undefined&&typeof value.showPageNumbers!=='boolean')throw new Error('Choose a supported reference style version, layout variant and page-number setting.');
 return {id:spec.id,version:spec.version,variant,showPageNumbers:value.showPageNumbers??false};
}
export const validateReferenceStyle=normalizeReferenceStyle;
export function getReferenceStylePrompt(book){const selected=normalizeReferenceStyle(book?.referenceStyle);if(!selected)return '';const spec=referenceStyleDefinition(selected.id);return [spec.artDirection,...spec.guardrails].join('\n');}
export function referenceStyleWritingTargets(book){const selection=normalizeReferenceStyle(book?.referenceStyle);if(!selection)return [];return Array.from({length:sceneCountFor(book)},(_,index)=>{const zone=selection.variant==='full-image'?'bottom':alternating[index%alternating.length],narrow=['bottom-left','top-right','bottom-right','top-left'].includes(zone);return {index:index+1,zone,min:narrow?10:25,max:narrow?16:40};});}

function captionFrame(book,zone,pageNumbers){
 const panel=sourcePanels[zone],g=pageGeometry(book),sx=g.trimWidth/720,sy=g.trimHeight/720;
 // One scene may be placed more than once. Intersect the applicable binding-safe areas.
 const areas=(pageNumbers.length?pageNumbers:[1,2]).map(n=>pageGeometry(book,n).safe),left=Math.max(...areas.map(a=>a.x)),top=Math.max(...areas.map(a=>a.y)),right=Math.min(...areas.map(a=>a.x+a.w)),bottom=Math.min(...areas.map(a=>a.y+a.h));
 const raw={x:panel.x*sx,y:panel.y*sy,w:panel.w*sx,h:panel.h*sy},w=Math.min(raw.w,right-left),h=Math.min(raw.h,bottom-top);
 return {frame:{x:round(Math.max(left,Math.min(raw.x,right-w))),y:round(Math.max(top,Math.min(raw.y,bottom-h))),w:round(w),h:round(h)},raw,adapted:raw.x<left||raw.y<top||raw.x+raw.w>right||raw.y+raw.h>bottom};
}
function candidate(book,id,{variant='alternating',showPageNumbers=false}={}){
 const selection=normalizeReferenceStyle({id,variant,showPageNumbers}),spec=referenceStyleDefinition(id),before=clone(book),keepSequence=Array.isArray(book.pageSequence);
 const next=keepSequence?clone(book):applyLayoutPreset(book,'overlay',{preview:true});
 const pages=physicalPages(next),changes=[],warnings=[],g=pageGeometry(next),scale=Math.min(g.trimWidth,g.trimHeight)/720;
 for(const [index,scene]of next.scenes.entries()){
  const design=scene.design,story=design.layers.find(layer=>layer.id==='story'),side=story?.side||(next.layout==='facing'?'text':'art'),numbers=pages.filter(page=>page.sceneIndex===index&&page.side===side).map(page=>page.number),zone=variant==='full-image'?'bottom':alternating[index%alternating.length],placement=captionFrame(next,zone,numbers);
  if(!story&&design.layers.length>=20){warnings.push(`Scene ${index+1} has no Story layer and already has 20 layers.`);continue;}
  const layer=story||{id:'story',kind:'text',side,locked:false,hidden:false,aspectLocked:false,opacity:1,text:scene.text};
  Object.assign(layer,placement.frame,{font:spec.typography.font,size:round(spec.typography.sourceSize*scale),bold:false,italic:false,align:spec.typography.align,color:spec.typography.color,fill:spec.typography.fill,fillOpacity:spec.typography.fillOpacity,padding:round(spec.typography.padding*scale),radius:round(spec.typography.radius*scale),rotation:0});
  if(!story)design.layers.push(layer);
  const bleed=next.format.bleed?9:0,targetW=g.trimWidth+bleed*2,targetH=g.trimHeight+bleed*2,ratio=scene.image?.width>0&&scene.image?.height>0?scene.image.width/scene.image.height:targetW/targetH,w=Math.max(targetW,targetH*ratio),h=w/ratio;
  Object.assign(design.image,{x:round((g.trimWidth-w)/2),y:round((g.trimHeight-h)/2),w:round(w),h:round(h),rotation:0});
  changes.push({scene:index+1,zone,frame:clone(placement.frame),fontSize:layer.size,safeInsetApplied:placement.adapted,restoredStory:!story});
 }
 const blockers=[];
 next.scenes.forEach((scene,index)=>{
  const old=before.scenes[index].design,oldEntries=[{id:'image',...old.image},...old.layers],newEntries=[{id:'image',...scene.design.image},...scene.design.layers];
  for(const entry of oldEntries){const after=newEntries.find(item=>item.id===entry.id);if(JSON.stringify(entry)===JSON.stringify(after))continue;const lockedMember=entry.locked||entry.groupId&&oldEntries.some(item=>item.groupId===entry.groupId&&item.locked);if(lockedMember)blockers.push({scene:index+1,layer:entry.id,reason:entry.locked?'Layer is locked':'A member of its group is locked'});}
  if(!old.layers.some(layer=>layer.id==='story')&&old.layers.length>=20)blockers.push({scene:index+1,layer:'story',reason:'No room for a restored Story text layer'});
 });
 next.referenceStyle=selection;next.checks=Object.fromEntries(Object.keys(next.checks||{}).map(key=>[key,false]));
 if(keepSequence)warnings.push('Your custom physical sequence and independent page designs are preserved. Existing text-only leaves keep their text/art side.');
 if(before.format.pages!==next.format.pages)warnings.push(`The default story layout changes from ${before.format.pages} to ${next.format.pages} physical pages. Your ${next.scenes.length} scenes and their artwork are retained.`);
 warnings.push('The source PDF has 29 pages, including 28 story pages. This preset keeps your existing scenes; add any extra pages explicitly in Pages.');
 warnings.push('Check caption fit after applying. Text is not rewritten or automatically shrunk to fit.');
 warnings.push(showPageNumbers?'Printed page numbers are on. Review any overlap with bottom captions and move the caption before print export.':'Printed story and custom-page numbers are omitted to keep measured bottom captions clear. Physical page numbers remain available in the reader; supplementary pages keep their folios.');
 const lowResolution=next.scenes.filter(scene=>scene.image?.width&&Math.min(scene.image.width/(scene.design.image.w/72),scene.image.height/(scene.design.image.h/72))<300).length;
 if(lowResolution)warnings.push(`${lowResolution} existing illustration${lowResolution===1?'':'s'} would be below 300 placed PPI with full-page cropping. Original files are not upscaled; review resolution before print export.`);
 return {next,selection,changes,blockers,warnings,source:spec.source,fromPages:before.format.pages,toPages:next.format.pages,preservedCustomPages:keepSequence?book.pageSequence.filter(page=>page.source!=='scene').length:0};
}
export function previewReferenceStyle(book,id,options={}){const {next,...preview}=candidate(book,id,options);return preview;}
export function applyReferenceStyle(book,id,options={}){const result=candidate(book,id,options);if(result.blockers.length)throw new Error('Unlock affected layers before applying this style: '+result.blockers.map(item=>`Scene ${item.scene} · ${item.layer} (${item.reason})`).join('; '));return result.next;}
