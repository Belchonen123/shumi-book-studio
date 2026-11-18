import schema from './page-model.json' with {type:'json'};
import {pageSequence,templatePageDesign} from './page-sequence.js';
import {pageGeometry} from './book-format.js';

export const pageModelVersion=schema.version;
const clone=value=>structuredClone(value);

/** The canonical ordered physical-page graph. Scene references are never deleted. */
export function physicalPages(book){
 const descriptors=pageSequence(book),count=descriptors.length,format={...book.format,pages:count};
 return descriptors.map((descriptor,index)=>{
  const geometry=pageGeometry(format,index+1),{trimWidth:width,trimHeight:height}=geometry;
  let page={id:descriptor.id,source:descriptor.source,number:index+1,width,height,geometry};
  if(descriptor.source==='blank')return {...page,kind:'blank',blank:true,title:descriptor.title||'Blank page',background:schema.blankBackground,layers:[],footer:null};
  if(descriptor.source==='scene'){
   const source=book.scenes[descriptor.scene-1],scene=descriptor.design?{...source,design:clone(descriptor.design)}:source;
   page={...page,kind:'scene',scene,sceneIndex:descriptor.scene-1,side:descriptor.side,background:scene.design.background,...(descriptor.design?{design:clone(descriptor.design)}:{}),...(descriptor.title?{title:descriptor.title}:{})};
  }else{
   const template=descriptor.source==='template'?schema.supplements[descriptor.template]:null,design=descriptor.design?clone(descriptor.design):templatePageDesign(book,descriptor.template),layers=design.layers;
   const activity=Boolean(template?.activity&&!descriptor.design),title=descriptor.title||layers.find(layer=>layer.kind==='text')?.text||'Designed page';
   page={...page,kind:template?'supplement':'custom',title,text:layers.filter(layer=>layer.kind==='text').slice(1).map(layer=>layer.text).join('\n\n'),side:'art',background:design.background,layers,design,activity,...(descriptor.imageScene?{imageScene:descriptor.imageScene,image:book.scenes[descriptor.imageScene-1].image}:{}),...(activity?{activityBox:{...schema.styles.activityBox,x:schema.styles.activityBox.x*width/612,y:schema.styles.activityBox.y*height/612,w:schema.styles.activityBox.w*width/612,h:schema.styles.activityBox.h*height/612}}:{})};
  }
  const hideFolio=book.referenceStyle?.id==='playground-picturebook'&&book.referenceStyle.showPageNumbers!==true&&descriptor.source!=='template';
  return {...page,footer:hideFolio?null:{...schema.styles.footer,x:width/2,y:height-(schema.page.height-schema.styles.footer.y),text:String(index+1)}};
 });
}

/** Serializable source references and geometry, without embedding artwork bytes/URLs. */
export function pagePlan(book){return {version:pageModelVersion,layout:book.layout,pages:physicalPages(book).map(({scene,image,...page})=>page)};}
