import {buildReadAlongModel,createReadAlongController,mountReadAlongView,readAlongStyles} from './read-along.js';
import {physicalPages} from './page-model.js';
const esc=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const scriptJson=value=>JSON.stringify(value).replace(/</g,'\\u003c').replace(/\u2028/g,'\\u2028').replace(/\u2029/g,'\\u2029');
const pageCss=`*{box-sizing:border-box}body{margin:0;background:#f0f3e8;color:#294d38}.reader-leaf{position:relative;overflow:hidden;background:#fffdf7;flex-shrink:0}.page-canvas{width:612px;height:612px;position:relative;transform-origin:top left;overflow:hidden;text-align:left;isolation:isolate}.design-layer{position:absolute;box-sizing:border-box;transform-origin:center}.layer-fill{position:absolute;inset:0}.text-content{position:absolute;inset:0;white-space:pre-wrap;overflow:hidden;line-height:1.3;overflow-wrap:break-word}.image-layer img{width:100%;height:100%;object-fit:fill}.reader-model-footer{position:absolute;transform:translateX(-50%);line-height:1.2;white-space:nowrap}.reader-activity-box{position:absolute;box-sizing:border-box}.empty-art{position:absolute;inset:60px;display:flex;align-items:center;justify-content:center;background:#eff2e8;color:#839474;font:18px 'Source Sans 3'}.edition-licenses{max-width:1150px;margin:20px auto;padding:15px;font:11px/1.5 'Source Sans 3',Arial,sans-serif}.edition-licenses pre{white-space:pre-wrap;overflow-wrap:anywhere}`;
function base64(bytes){let binary='';for(let index=0;index<bytes.length;index+=32768)binary+=String.fromCharCode(...bytes.subarray(index,index+32768));return btoa(binary);}

async function decodeReadingImage(blob){
 if(typeof globalThis.createImageBitmap==='function'){
  const image=await globalThis.createImageBitmap(blob);
  return {image,width:image.width,height:image.height,close:()=>image.close()};
 }
 if(typeof globalThis.Image==='function'&&globalThis.URL?.createObjectURL){
  const image=new globalThis.Image(),url=URL.createObjectURL(blob);
  try{
   await new Promise((resolve,reject)=>{image.onload=resolve;image.onerror=()=>reject(new Error('Could not decode story artwork for the reading edition.'));image.src=url;});
   return {image,width:image.naturalWidth,height:image.naturalHeight,close:()=>URL.revokeObjectURL(url)};
  }catch(error){URL.revokeObjectURL(url);throw error;}
 }
 throw new Error('This browser cannot prepare portable reading artwork. Use a current browser to export this edition.');
}
function readingCanvas(width,height){
 const canvas=typeof globalThis.OffscreenCanvas==='function'?new OffscreenCanvas(width,height):globalThis.document?.createElement('canvas');
 if(!canvas)throw new Error('This browser cannot prepare portable reading artwork.');
 canvas.width=width;canvas.height=height;return canvas;
}
async function canvasImage(canvas,type,quality){
 if(typeof canvas.convertToBlob==='function')return canvas.convertToBlob({type,quality});
 return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Could not encode portable reading artwork.')),type,quality));
}

/** Screen-only derivative. A transparent canvas and PNG fallback preserve alpha. */
export async function createReadingImage(asset,{maxEdge=1600,quality=.9,maxBytes=8*1024*1024,decodeImage=decodeReadingImage,createCanvas=readingCanvas}={}){
 const decoded=await decodeImage(new Blob([asset.bytes],{type:asset.type}));
 try{
  const {width,height}=decoded;
  if(!Number.isFinite(width)||!Number.isFinite(height)||width<1||height<1||width*height>64*1024*1024)throw new Error('Story artwork has unsupported dimensions for the reading edition.');
  const ratio=Math.min(1,maxEdge/Math.max(width,height)),targetWidth=Math.max(1,Math.round(width*ratio)),targetHeight=Math.max(1,Math.round(height*ratio));
  const canvas=createCanvas(targetWidth,targetHeight),context=canvas.getContext('2d',{alpha:true});
  if(!context)throw new Error('This browser cannot prepare portable reading artwork.');
  context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';context.drawImage(decoded.image,0,0,targetWidth,targetHeight);
  let blob;
  try{blob=await canvasImage(canvas,'image/webp',quality);}catch{blob=await canvasImage(canvas,'image/png');}
  // Browsers without WebP encoding return PNG. Never flatten transparency into JPEG.
  if(!['image/webp','image/png'].includes(blob.type))blob=await canvasImage(canvas,'image/png');
  if(!['image/webp','image/png'].includes(blob.type))throw new Error('This browser cannot encode portable reading artwork.');
  if(blob.size>maxBytes)throw new Error('An optimized story image exceeds the reading edition download size limit.');
  return {bytes:new Uint8Array(await blob.arrayBuffer()),type:blob.type,width:targetWidth,height:targetHeight};
 }finally{decoded.close?.();}
}

/** Packages only visible page content/artwork, not private source notes, keys or review history. */
export async function buildReadAlongHtml(book,{renderPage,fetchImpl=globalThis.fetch,origin=globalThis.location?.origin,maxBytes=120*1024*1024,maxSourceImageBytes=32*1024*1024,imageTransformer=createReadingImage,onProgress=()=>{}}={}){
 if(!origin||!/^https?:\/\//.test(origin))throw new Error('Open the studio through its local or hosted web address to export a read-along edition.');
 let totalBytes=0,embeddedBytes=0;const copy=structuredClone(book),assets=new Map();
 function accountEmbedded(bytes){embeddedBytes+=bytes.byteLength;if(embeddedBytes>maxBytes)throw new Error('This reading edition exceeds the download size limit.');}
 async function bytesFor(path,sourceLimit){
  const url=new URL(path,origin);if(url.origin!==origin||!['http:','https:'].includes(url.protocol))throw new Error('Read-along export can embed only artwork and fonts served by this studio.');
  const response=await fetchImpl(url.href,{credentials:'same-origin'});if(!response.ok)throw new Error('Could not embed a required read-along asset: '+url.pathname);
  const announced=Number(response.headers?.get?.('content-length')||0);
  if(announced>sourceLimit)throw new Error('A source asset exceeds the reading edition download size limit.');
  const bytes=new Uint8Array(await response.arrayBuffer());totalBytes+=bytes.byteLength;
  if(bytes.byteLength>sourceLimit)throw new Error('A source asset exceeds the reading edition download size limit.');
  return {bytes,type:response.headers?.get?.('content-type')?.split(';')[0]};
 }
 for(const design of [...copy.scenes.map(scene=>scene.design),...(copy.pageSequence||[]).map(page=>page.design).filter(Boolean)]){design.layers=design.layers.filter(layer=>!layer.hidden&&layer.opacity>0);if(design.image.opacity<=0)design.image.hidden=true;}
 const usedImages=new Set(physicalPages(copy).flatMap(page=>{const design=page.scene?.design||page.design,image=page.scene?.image||page.image;return page.side==='art'&&image&&!design.image.hidden&&design.image.opacity>0?[image.url]:[];}));
 for(const scene of copy.scenes){
  if(!scene.image||!usedImages.has(scene.image.url))continue;
  const url=scene.image.url;
  if(!assets.has(url)){
   onProgress('Optimizing story artwork for portable reading…');const source=await bytesFor(url,maxSourceImageBytes);
   if(!['image/png','image/jpeg','image/webp'].includes(source.type))throw new Error('A story image has an unsupported media type for the reading edition.');
   const result=await imageTransformer(source,{maxEdge:1600,quality:.9,maxBytes:Math.min(8*1024*1024,maxBytes)});
   if(!(result?.bytes instanceof Uint8Array)||!['image/png','image/jpeg','image/webp'].includes(result.type)||result.bytes.byteLength>Math.min(8*1024*1024,maxBytes))throw new Error('Optimized story artwork exceeds the reading edition download size limit or has an unsupported media type.');
   accountEmbedded(result.bytes);assets.set(url,'data:'+result.type+';base64,'+base64(result.bytes));
  }
  scene.image.url=assets.get(url);
 }
 let fontCss='';const licenses=[];
 for(const [family,file]of [['Source Serif 4','SourceSerif4'],['Source Sans 3','SourceSans3']]){
  for(const [variant,weight,style]of [['Regular',400,'normal'],['Bold',700,'normal'],['Italic',400,'italic'],['BoldItalic',700,'italic']]){onProgress('Embedding reading fonts…');const {bytes}=await bytesFor('/fonts/'+file+'-'+variant+'.ttf',8*1024*1024);accountEmbedded(bytes);fontCss+=`@font-face{font-family:'${family}';src:url('data:font/ttf;base64,${base64(bytes)}') format('truetype');font-weight:${weight};font-style:${style}}`;}
  const {bytes}=await bytesFor('/fonts/OFL-'+file+'.txt',256*1024);accountEmbedded(bytes);licenses.push({family,text:new TextDecoder().decode(bytes)});
 }
 const model=buildReadAlongModel(copy),readingModel={title:model.title,screens:model.screens.map(screen=>({width:screen.width,height:screen.height,label:screen.label,pageNumbers:screen.pageNumbers,sceneNumbers:screen.sceneNumbers,text:screen.text}))};
 const spreads=model.screens.map(screen=>screen.pages.map(page=>renderPage(page,page.number,1)).join('').replaceAll('font-family:&quot;Georgia&quot;;','font-family:&quot;Georgia&quot;,&quot;Source Serif 4&quot;;').replaceAll('font-family:&quot;Arial&quot;;','font-family:&quot;Arial&quot;,&quot;Source Sans 3&quot;;').replaceAll('font-family:&quot;Verdana&quot;;','font-family:&quot;Verdana&quot;,&quot;Source Sans 3&quot;;'));
 const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(book.title)} · Read along</title><style>${fontCss}${pageCss}${readAlongStyles}</style></head><body><main id="reading-edition"></main><details class="edition-licenses"><summary>Reading edition & font licenses</summary><p>This file includes the book’s visible page text, artwork and reading fonts. Artwork is resized to at most 1600 pixels and compressed for portable screen reading; the original illustrations and print files remain unchanged. Narration uses local device voices where available; no audio track, AI request or outside service is included. This reading edition is separate from the print files.</p>${licenses.map(license=>`<h3>${license.family}</h3><pre>${esc(license.text)}</pre>`).join('')}</details><script>const createReadAlongController=${createReadAlongController.toString()};const mountReadAlongView=${mountReadAlongView.toString()};const model=${scriptJson(readingModel)},spreads=${scriptJson(spreads)};const dispose=mountReadAlongView(document.getElementById('reading-edition'),{model,renderSpread:index=>spreads[index]});window.addEventListener('pagehide',dispose);</script></body></html>`;
 const htmlBytes=new TextEncoder().encode(html).byteLength;
 if(htmlBytes>maxBytes)throw new Error('This reading edition exceeds the download size limit after embedding artwork and fonts. Use smaller review artwork.');
 return {html,assetCount:assets.size,totalBytes,embeddedBytes,htmlBytes};
}

export async function downloadReadAlong(book,options){const result=await buildReadAlongHtml(book,options),url=URL.createObjectURL(new Blob([result.html],{type:'text/html;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download=(book.title.replace(/[^a-z0-9-]/gi,'-')||'book')+'-read-along.html';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);return result;}
