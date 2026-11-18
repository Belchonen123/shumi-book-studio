import schema from './page-model.json' with {type:'json'};

export const MAX_PHYSICAL_PAGES=828;
const clone=value=>structuredClone(value);
const pageId=/^[A-Za-z0-9_-]{1,80}$/;
const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
const valueAt=(object,path)=>path.split('.').reduce((value,key)=>value?.[key],object);
const dimension=book=>({width:(book.format?.trim?.[0]||8.5)*72,height:(book.format?.trim?.[1]||8.5)*72});
function fail(message){throw new Error('Page sequence: '+message);}
function nextId(){return 'page-'+globalThis.crypto.randomUUID();}
function imageDesign(width,height){const inset=Math.min(54,width*.09,height*.09);return {locked:false,hidden:true,aspectLocked:true,x:inset,y:inset,w:width-inset*2,h:height-inset*2,opacity:1,brightness:1,contrast:1,saturation:1,blur:0,rotation:0,flip:false};}
export function emptyPageDesign(book){const {width,height}=dimension(book);return {background:schema.page.background,snapping:{enabled:false,step:6},image:imageDesign(width,height),layers:[]};}
function scaledLayer(layer,book){const {width,height}=dimension(book),sx=width/schema.page.width,sy=height/schema.page.height,scale=Math.min(sx,sy);return {...clone(layer),x:layer.x*sx,y:layer.y*sy,w:layer.w*sx,h:layer.h*sy,size:layer.size===undefined?undefined:Math.max(8,layer.size*scale),padding:layer.padding===undefined?0:layer.padding*scale,locked:false,hidden:false,aspectLocked:false};}
export function templatePageDesign(book,template){
 const spec=schema.supplements[template];if(!spec)fail('Choose a known supplementary-page template.');
 const bindings=Object.fromEntries(Object.entries(schema.bindings).map(([key,rule])=>{let value=valueAt(book,rule.path);if(rule.join&&Array.isArray(value))value=value.map(String).join(rule.join);value=value===undefined||value===null?'':String(value);return [key,value.trim()?value:rule.fallback];}));
 const fill=text=>String(text).replace(/\{\{([a-zA-Z]+)\}\}/g,(_,key)=>bindings[key]??'');
 const body=fill(spec.text),chunks=body.match(/[\s\S]{1,4000}/g)||[''],bodyHeight=spec.activity?schema.styles.activityBodyHeight:schema.styles.body.h;
 const design=emptyPageDesign(book);design.layers=[scaledLayer({...schema.styles.title,id:template+'-title',side:'art',text:fill(spec.title)},book),...chunks.map((text,index)=>scaledLayer({...schema.styles.body,id:template+'-body'+(index?'-'+index:''),side:'art',text,y:schema.styles.body.y+bodyHeight/chunks.length*index,h:bodyHeight/chunks.length},book))];
 return design;
}

/** Stable descriptors, without changing the canonical scene/manuscript objects. */
export function defaultPageSequence(book){
 const layout=schema.layouts[book.layout];if(!layout)throw new Error('Choose a supported page layout.');if(!Array.isArray(book.scenes))throw new Error('The book must contain a scene list.');
 const template=id=>id==='blank'?{id:'front-blank',source:'blank'}:{id,source:'template',template:id};
 return [...layout.front.map(template),...book.scenes.flatMap((scene,index)=>layout.scene.map(side=>side==='blank'?{id:`scene-${index+1}-blank`,source:'blank'}:{id:`scene-${index+1}-${side}`,source:'scene',scene:index+1,side})),...layout.back.map(template)];
}

/** Validate structure on both sides; a server caller can supply its full design validator. */
export function validatePageSequence(value,book,{validateDesign}={}){
 if(!Array.isArray(value)||!value.length||value.length>MAX_PHYSICAL_PAGES)fail('Use between 1 and 828 physical pages.');
 const ids=new Set();return value.map(raw=>{
  if(!object(raw)||!pageId.test(raw.id)||ids.has(raw.id)||!['scene','template','blank','custom'].includes(raw.source))fail('Every page needs a unique valid ID and supported source.');ids.add(raw.id);
  const result={id:raw.id,source:raw.source};
  if(raw.title!==undefined){if(typeof raw.title!=='string'||raw.title.length>120)fail('Page labels may contain at most 120 characters.');result.title=raw.title;}
  const sceneNumber=(n,label)=>{if(!Number.isInteger(n)||n<1||n>book.scenes.length)fail(label+' must refer to an existing scene.');return n;};
  if(raw.source==='scene'){result.scene=sceneNumber(raw.scene,'A scene page');if(!['text','art'].includes(raw.side))fail('A scene page needs a text or art side.');result.side=raw.side;}
  if(raw.source==='template'){if(!Object.hasOwn(schema.supplements,raw.template))fail('Unknown supplementary-page template.');result.template=raw.template;}
  if(raw.imageScene!==undefined){if(!['custom','template'].includes(raw.source))fail('Only designed pages can choose a separate illustration.');result.imageScene=sceneNumber(raw.imageScene,'Artwork');}
  if(raw.design!==undefined){if(raw.source==='blank')fail('Convert a blank page before adding a design.');if(!object(raw.design)||!Array.isArray(raw.design.layers)||raw.design.layers.length>20||!object(raw.design.image))fail('A page design needs bounded layers and image geometry.');result.design=validateDesign?validateDesign(raw.design):clone(raw.design);if(raw.source!=='scene'&&result.design.layers.some(layer=>layer.side!=='art'))fail('Independent page layers must use the art side.');}
  if(raw.source==='custom'&&!result.design)fail('A custom page needs an editable design.');
  return result;
 });
}

export function pageSequence(book){return book.pageSequence===undefined?defaultPageSequence(book):validatePageSequence(book.pageSequence,book);}
export function pageDescriptor(book,id){const page=pageSequence(book).find(item=>item.id===id);if(!page)fail('The selected page no longer exists.');return page;}
export function pageDesign(book,id){const page=typeof id==='string'?pageDescriptor(book,id):id;if(page.design)return clone(page.design);if(page.source==='scene')return clone(book.scenes[page.scene-1].design);if(page.source==='template'){const design=templatePageDesign(book,page.template);if(schema.supplements[page.template].activity){const rect=scaledLayer(schema.styles.activityBox,book);design.layers.push({id:page.id.slice(0,71)+'-activity',kind:'rect',side:'art',locked:false,hidden:false,aspectLocked:false,x:rect.x,y:rect.y,w:rect.w,h:rect.h,rotation:0,opacity:1,fill:'#eff2e8',fillOpacity:1,padding:0});}return design;}return emptyPageDesign(book);}

function customPage(book,{kind='text',imageScene,title='New page',text='Your text here',id=nextId()}={}){
 if(!['text','art','composed','blank'].includes(kind))fail('Choose text, artwork, composition or blank.');
 if(kind==='blank')return {id,source:'blank',title:'Blank page'};
 const design=emptyPageDesign(book),{width,height}=dimension(book),inset=Math.min(54,width*.09,height*.09);
 if(kind!=='art')design.layers=[{...scaledLayer(schema.styles.body,book),id:'text-'+id.slice(0,75),side:'art',text:String(text),x:inset,y:kind==='composed'?height*.65:height*.27,w:width-inset*2,h:kind==='composed'?height*.24:height*.45,font:'Source Serif 4',size:Math.max(12,24*Math.min(width,height)/612),padding:12,fillOpacity:kind==='composed'?.9:0}];
 const result={id,source:'custom',title:String(title),design};if(imageScene!==undefined){result.imageScene=imageScene;design.image.hidden=false;}return result;
}

/** Pure, reversible mutations. No artwork, manuscript, or original scene is deleted. */
export function applyPageOperation(book,operation,{idFactory=nextId,validateDesign}={}){
 if(!object(operation))fail('Choose a page operation.');
 const result=clone(book);let pages=pageSequence(book).map(clone);const locate=id=>{const index=pages.findIndex(page=>page.id===id);if(index<0)fail('The selected page no longer exists.');return index;};
 if(operation.type==='reset'){delete result.pageSequence;result.format={...result.format,pages:defaultPageSequence(result).length};return result;}
 if(operation.type==='add'){
  const count=operation.count??1;if(!Number.isInteger(count)||count<1||count>MAX_PHYSICAL_PAGES||pages.length+count>MAX_PHYSICAL_PAGES)fail('Choose a page quantity that keeps the edition at 828 pages or fewer.');
  const added=Array.from({length:count},()=>customPage(book,{...operation,id:idFactory()})),at=operation.afterId===undefined?pages.length:locate(operation.afterId)+1;pages.splice(at,0,...added);
 }else if(operation.type==='remove'){if(pages.length===1)fail('Keep at least one page.');pages.splice(locate(operation.id),1);
 }else if(operation.type==='move'){const from=locate(operation.id);if(!Number.isInteger(operation.to)||operation.to<0||operation.to>=pages.length)fail('Choose an existing destination page.');const [item]=pages.splice(from,1);pages.splice(operation.to,0,item);
 }else if(operation.type==='duplicate'){
  const index=locate(operation.id),source=pages[index],id=idFactory();let copy;
  if(source.source==='blank')copy={id,source:'blank',title:source.title||'Blank page'};
  else{const design=pageDesign(book,source);design.layers=design.layers.filter(layer=>source.source!=='scene'||layer.side===source.side).map(layer=>({...layer,side:'art'}));const imageScene=source.source==='scene'&&source.side==='art'?source.scene:source.imageScene;if(imageScene===undefined)design.image.hidden=true;copy={id,source:'custom',title:String(source.title||source.source==='template'&&schema.supplements[source.template].title||source.source==='scene'&&`Scene ${source.scene} · ${source.side}`||'Page').slice(0,115)+' copy',design,...(imageScene===undefined?{}:{imageScene})};}
  pages.splice(index+1,0,copy);
 }else if(operation.type==='edit'){
  const index=locate(operation.id),source=pages[index];if(source.source==='blank')pages[index]=customPage(book,{kind:'text',id:source.id,title:operation.title||'Designed page',text:''});
  const target=pages[index];for(const key of ['title','design','imageScene'])if(Object.hasOwn(operation,key)){if(operation[key]===null&&key==='imageScene')delete target[key];else target[key]=clone(operation[key]);}
 }else fail('Unsupported page operation.');
 result.pageSequence=validatePageSequence(pages,result,{validateDesign});result.format={...result.format,pages:result.pageSequence.length};return result;
}

export function pageSequenceWarnings(book){const pages=pageSequence(book),warnings=[];if(pages.length%2)warnings.push('This edition has an odd page count. Add or remove a page before print export.');const visibleScenes=new Set(pages.filter(p=>p.source==='scene').map(p=>p.scene));for(let i=1;i<=book.scenes.length;i++)if(!visibleScenes.has(i))warnings.push(`Scene ${i} is absent from this page sequence; its manuscript and artwork remain saved.`);return warnings;}
