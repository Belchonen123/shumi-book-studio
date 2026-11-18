import schema from './cover-model.json' with {type:'json'};
import {normalizeBookFormat,plannerInk} from './book-format.js';
export const coverSchema=schema;
const same=(a,b)=>Array.isArray(a)&&a.length===b.length&&a.every((v,i)=>v===b[i]);
export function coverTemplateIssues(book){
 const f=normalizeBookFormat(book);if(f.binding!=='hardcover')return [];
 const t=f.coverTemplate;
 if(!t)return ['Hardcover cover: enter the dimensions from the KDP cover template for this exact edition.'];
 const issues=[];
 if(!same(t.trim,f.trim)||t.pages!==f.pages||t.ink!==f.ink||t.paper!==f.paper)issues.push('Hardcover cover template is for a different trim, page count, ink or paper. Download the matching KDP template.');
 const limits={panelWidth:[f.trim[0],f.trim[0]+1],panelHeight:[f.trim[1],f.trim[1]+1],wrap:[.1,1.5],hinge:[.05,1],spine:[.05,3]};
 for(const [key,[min,max]] of Object.entries(limits))if(typeof t[key]!=='number'||!Number.isFinite(t[key])||t[key]<min||t[key]>max)issues.push('Hardcover cover template: enter a valid '+key+' measurement in inches.');
 return issues;
}
export function coverGeometry(book){
 const f=normalizeBookFormat(book),trimWidth=f.trim[0]*72,trimHeight=f.trim[1]*72;
 if(f.binding==='hardcover'){
  const issues=coverTemplateIssues(book),t=f.coverTemplate;
  if(issues.length)return {available:false,issues,binding:f.binding,width:trimWidth*2+18,height:trimHeight+18,bleed:9,trim:trimWidth,trimWidth,trimHeight,panelWidth:trimWidth,panelHeight:trimHeight,safe:18,spinePoints:0,backX:9,frontX:9+trimWidth,spineX:9+trimWidth,templateSupplied:false};
  const panelWidth=t.panelWidth*72,panelHeight=t.panelHeight*72,wrap=t.wrap*72,hinge=t.hinge*72,spinePoints=t.spine*72;
  return {available:true,binding:f.binding,width:2*wrap+2*panelWidth+2*hinge+spinePoints,height:2*wrap+panelHeight,bleed:wrap,wrap,hinge,trim:trimWidth,trimWidth,trimHeight,panelWidth,panelHeight,safe:Math.max(18,45.72-wrap),spinePoints,backX:wrap,frontX:wrap+panelWidth+2*hinge+spinePoints,spineX:wrap+panelWidth+hinge,templateSupplied:true};
 }
 const coefficient=schema.paperbackSpineInchesPerPage[`${plannerInk(f.ink)}:${f.paper}`]??schema.paperbackSpineInchesPerPage['black:'+f.paper],spinePoints=f.pages*coefficient*72,bleed=9;
 return {available:true,binding:f.binding,width:trimWidth*2+bleed*2+spinePoints,height:trimHeight+bleed*2,bleed,trim:trimWidth,trimWidth,trimHeight,panelWidth:trimWidth,panelHeight:trimHeight,safe:36,spinePoints,backX:bleed,frontX:bleed+trimWidth+spinePoints,spineX:bleed+trimWidth,templateSupplied:false};
}
export function defaultCoverDesign(book){
 const d=structuredClone(schema.defaults);if(!book)return d;
 const g=coverGeometry(book),sx=g.panelWidth/612,sy=g.panelHeight/612;
 for(const box of [d.image,...d.textBoxes]){for(const k of ['x','w'])box[k]*=sx;for(const k of ['y','h'])box[k]*=sy;if(box.size)box.size=Math.max(8,box.size*Math.min(sx,sy));}
 const inset=g.binding==='hardcover'?g.safe:18,bar=barcode(g);
 for(const box of d.textBoxes){box.w=Math.min(box.w,g.panelWidth-2*inset);box.h=Math.min(box.h,g.panelHeight-2*inset);box.x=Math.max(inset,Math.min(box.x,g.panelWidth-inset-box.w));box.y=Math.max(inset,Math.min(box.y,g.panelHeight-inset-box.h));if(box.id==='description'&&box.x+box.w>bar.x)box.h=Math.min(box.h,bar.y-12-box.y);}
 return d;
}
export function coverText(book,id){return {title:book.title,author:book.metadata.author||'Author to be confirmed',series:book.metadata.series,description:book.metadata.description}[id]||'';}
function barcode(g){return {x:g.panelWidth-198,y:g.binding==='hardcover'&&g.wrap!==undefined?g.panelHeight-Math.max(18,54.72-g.wrap)-86.4:g.panelHeight-108,w:144,h:86.4};}
export function coverPlan(book){
 const design=book.coverDesign||defaultCoverDesign(book),g=coverGeometry(book),asset=book.scenes[design.image.scene-1]?.image||null,bar=barcode(g);
 return {version:2,...g,colors:design.colors,font:design.font,panels:[{id:'back',x:0,y:0,w:g.spineX,h:g.height,fill:design.colors.back},{id:'spine',x:g.spineX,y:0,w:g.spinePoints,h:g.height,fill:design.colors.spine},{id:'front',x:g.spineX+g.spinePoints,y:0,w:g.width-g.spineX-g.spinePoints,h:g.height,fill:design.colors.front}],image:{...design.image,x:g.frontX+design.image.x,y:g.bleed+design.image.y,asset,fit:'cover'},layers:design.textBoxes.map(box=>({...box,id:'cover-'+box.id,kind:'text',side:'art',x:(box.panel==='front'?g.frontX:g.backX)+box.x,y:g.bleed+box.y,text:coverText(book,box.id),font:design.font,padding:0,bold:false,italic:false,rotation:0,opacity:1,fill:'#ffffff',fillOpacity:0})),barcode:{...bar,x:g.backX+bar.x,y:g.bleed+bar.y},spineText:false,templateVerified:false};
}
export function coverIssues(book){
 const d=book.coverDesign||defaultCoverDesign(book),g=coverGeometry(book),issues=[...(g.issues||[])],safe=g.binding==='hardcover'?g.safe:18,bar=barcode(g);
 for(const b of d.textBoxes){
  if(b.x<safe||b.y<safe||b.x+b.w>g.panelWidth-safe||b.y+b.h>g.panelHeight-safe)issues.push('Cover '+b.id+': text box crosses the cover safety guide.');
  if(b.panel==='back'&&b.x<bar.x+bar.w&&b.x+b.w>bar.x&&b.y<bar.y+bar.h&&b.y+b.h>bar.y)issues.push('Cover '+b.id+': text overlaps the reserved barcode area.');
 }
 const asset=book.scenes[d.image.scene-1]?.image;
 if(!asset)issues.push('Cover artwork: the selected scene has no illustration.');
 else if(Math.min(asset.width/(d.image.w/72),asset.height/(d.image.h/72))<300)issues.push('Cover artwork: fewer than 300 source pixels per placed inch.');
 return issues;
}
