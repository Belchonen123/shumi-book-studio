import {PDFDocument} from 'pdf-lib';
import {zipSync,strToU8} from 'fflate';
import {normalizeBookFormat,pageGeometry,printFormatIssues,printFormatWarnings} from './book-format.js';
import {physicalPages,pagePlan} from './page-model.js';
import {coverPlan,coverIssues} from './cover-model.js';
import {reviewPackage,reviewSheet} from './review-package.js';
const SCALE=300/72,PX=2550;
const canvas=(w=PX,h=PX)=>Object.assign(document.createElement('canvas'),{width:w,height:h});
export async function ensureExportFonts(book,pages){
 if(!document.fonts)throw new Error('This browser cannot verify the fonts required for PDF export.');
 const styles=new Map();
 function use(font,size=17,bold=false,italic=false){const css=`${italic?'italic ':''}${bold?'bold ':''}${size}px ${JSON.stringify(font)}`;styles.set(css,font);}
 for(const layer of coverPlan(book).layers)use(layer.font,layer.size,layer.bold,layer.italic);
 for(const page of pages){
  if(page.footer)use(page.footer.font,page.footer.size);
  const layers=page.scene?page.scene.design.layers.filter(l=>l.side===page.side):page.layers||[];
  for(const l of layers)if(l.kind==='text'&&!l.hidden)use(l.font,l.size,l.bold,l.italic);
 }
 for(const [css,font] of styles){
  let faces;try{faces=await document.fonts.load(css,'Shumi 0123456789');}catch{throw new Error(`Could not load ${font}. Reload the studio before exporting.`);}
  if((['Source Serif 4','Source Sans 3'].includes(font)&&!faces.length)||!document.fonts.check(css))throw new Error(`Required font ${font} is unavailable. Export stopped to prevent substituted typography.`);
 }
}
export function exportIssues(book,pages){
 const issues=[...printFormatIssues(book),...coverIssues(book)];for(const issue of book.reviewContext?.issues||[])if(issue.bookId===book.id&&issue.status==='open'&&issue.severity==='blocker')issues.push(`Unresolved blocker on page ${issue.pageNumber}${issue.current?'':' (anchor changed since revision '+issue.revision+')'}: ${issue.note}`);
 if(!book.characterSheet)issues.push('Character reference sheet missing.');
 if(book.mode!=='ai')issues.push('The manuscript is a planning outline.');
 if(!String(book.metadata.author||'').trim())issues.push('Author name missing.');
 if(!String(book.metadata.imprint||'').trim())issues.push('Imprint missing.');
 for(const k of ['editorial','tradition','rights','metadata'])if(book.checks?.[k]!==true)issues.push('Human review not recorded: '+k);
 if(book.format.pages!==pages.length)issues.push('Page count does not match the physical page sequence.');
 return issues;
}
export function sourceAssets(book){
 const records=[book.styleReference,book.characterSheet,...(book.characterHistory||[]),...book.scenes.flatMap(s=>[s.image,...(s.imageHistory||[])])].filter(Boolean),files=new Map();
 for(const a of records)for(const file of [a.file,a.reference,a.derivedFrom,a.styleReference].filter(Boolean)){
  if(typeof file!=='string'||!new RegExp('^[a-z0-9-]+\\.png$').test(file))throw new Error('Invalid artwork filename in source package.');
  files.set(file,{file,url:'/assets/'+file});
 }
 return [...files.values()];
}
export function postingMetadata(book){return {...book.metadata,title:book.title,ageRange:book.age,format:book.format,layout:book.layout,collection:book.collection,sourcePassage:book.reference,aiDisclosure:book.provenance,keywordsStatus:'Draft candidates, no verified search volume or ranking promise',isbn:'Publisher to assign',categories:'Publisher to verify in KDP',territories:'Publisher to verify rights',publicationStatus:'Not submitted'};}
export function postingSheet(book){const format=normalizeBookFormat(book);const fields=[['Title',book.title],['Subtitle','Not set'],['Author / pen name',book.metadata.author||'Publisher to supply'],['Imprint',book.metadata.imprint||'Publisher to supply'],['Series',book.metadata.series],['Series number / edition','Publisher to confirm'],['Contributors','Publisher to confirm'],['Language',book.metadata.language||'English'],['Reader ages',book.age],['Description',book.metadata.description],['Keyword candidates',book.metadata.keywords.map((x,i)=>`${i+1}. ${x}`).join('\n')||'Not drafted'],['Print format',`${format.binding}; ${format.trim.join(' x ')} in; ${format.pages} pages; ${format.ink}; ${format.paper} paper; ${format.bleed?'bleed':'no bleed'}; ${book.layout} layout`],['ISBN / categories / territories / price','Publisher to confirm in KDP'],['AI disclosure',Object.entries(book.provenance).map(([k,v])=>`${k}: ${v}`).join('\n')],['Publication status','Not submitted; complete KDP Previewer and physical proof review']];return 'SHUMI — KDP POSTING WORKSHEET\n\n'+fields.map(([label,value])=>`${label}\n${value}`).join('\n\n')+'\n';}
const blobBytes=async c=>new Uint8Array(await (await new Promise(r=>c.toBlob(r,'image/png'))).arrayBuffer());
async function loadImage(url){const im=new Image();im.src=url;await im.decode();return im;}
function wrap(ctx,text,width){const lines=[];for(const paragraph of String(text).split('\n')){if(!paragraph){lines.push('');continue;}let line='';for(const word of paragraph.split(/\s+/)){const next=(line+' '+word).trim();if(ctx.measureText(next).width<=width)line=next;else{if(line)lines.push(line);line=word;while(ctx.measureText(line).width>width&&line.length>1){let n=line.length-1;while(n>1&&ctx.measureText(line.slice(0,n)).width>width)n--;lines.push(line.slice(0,n));line=line.slice(n);}}}lines.push(line);}return lines;}
function layerBounds(l){const a=l.rotation*Math.PI/180,cx=l.x+l.w/2,cy=l.y+l.h/2,points=[[-l.w/2,-l.h/2],[l.w/2,-l.h/2],[l.w/2,l.h/2],[-l.w/2,l.h/2]].map(([x,y])=>[cx+x*Math.cos(a)-y*Math.sin(a),cy+x*Math.sin(a)+y*Math.cos(a)]);return [Math.min(...points.map(p=>p[0])),Math.min(...points.map(p=>p[1])),Math.max(...points.map(p=>p[0])),Math.max(...points.map(p=>p[1]))];}
function drawLayer(ctx,l,issues,label,safe=null){if(l.hidden)return;ctx.save();ctx.translate(l.x+l.w/2,l.y+l.h/2);ctx.rotate(l.rotation*Math.PI/180);ctx.translate(-l.w/2,-l.h/2);ctx.globalAlpha=l.opacity*l.fillOpacity;ctx.fillStyle=l.fill;if(l.kind==='ellipse'){ctx.beginPath();ctx.ellipse(l.w/2,l.h/2,l.w/2,l.h/2,0,0,Math.PI*2);ctx.fill();}else if(l.radius>0){ctx.beginPath();ctx.roundRect(0,0,l.w,l.h,Math.min(l.radius,l.w/2,l.h/2));ctx.fill();}else ctx.fillRect(0,0,l.w,l.h);ctx.globalAlpha=l.opacity;if(l.kind==='text'){const inset=l.padding,leading=l.size*1.3;ctx.font=`${l.italic?'italic ':''}${l.bold?'bold ':''}${l.size}px ${JSON.stringify(l.font)}`;ctx.fillStyle=l.color;ctx.textAlign=l.align;ctx.textBaseline='top';const lines=wrap(ctx,l.text,l.w-2*inset);if(lines.length*leading>l.h-2*inset)issues.push(label+': text overflows its box.');if(l.opacity>0&&l.text.trim().toLowerCase()==='your text here')issues.push(label+': replace the draft text placeholder.');if(safe&&l.opacity>0&&l.text.trim()){const [x1,y1,x2,y2]=layerBounds(l);if(x1<safe.x||y1<safe.y||x2>safe.x+safe.w||y2>safe.y+safe.h)issues.push(label+': text outside the safe area.');}ctx.beginPath();ctx.rect(0,0,l.w,l.h);ctx.clip();const x=l.align==='center'?l.w/2:l.align==='right'?l.w-inset:inset;lines.forEach((line,i)=>ctx.fillText(line,x,inset+i*leading));}ctx.restore();}
function simple(ctx,p,issues){
 ctx.fillStyle=p.background;ctx.fillRect(0,0,p.width,p.height);if(p.blank)return;
 for(const layer of p.layers)drawLayer(ctx,layer,issues,`Page ${p.number} / ${layer.id}`,p.geometry.safe);
 const box=p.activityBox;if(box){ctx.save();ctx.strokeStyle=box.stroke;ctx.lineWidth=box.strokeWidth;ctx.beginPath();ctx.roundRect(box.x,box.y,box.w,box.h,box.radius);ctx.stroke();ctx.restore();}
}
export async function renderPage(book,p,number,images,issues,print){
 const g=p.geometry||pageGeometry(book,number),c=canvas(Math.ceil(g.pdfWidth*SCALE),Math.ceil(g.pdfHeight*SCALE)),ctx=c.getContext('2d');ctx.scale(SCALE,SCALE);ctx.fillStyle=p.background;ctx.fillRect(0,0,g.pdfWidth,g.pdfHeight);ctx.translate(g.offsetX,g.offsetY);
 if(p.scene||p.design){const s=p.scene||{index:number,image:p.image,design:p.design},d=s.design;
  if(p.side==='art'){
   if(d.image.hidden){if(p.scene)issues.push(`Scene ${s.index}: artwork is hidden.`);}
   else if(s.image){const a=d.image,im=images.get(s.image.file),ppi=Math.min(im.naturalWidth/(a.w/72),im.naturalHeight/(a.h/72));
    if(ppi<300)issues.push(`Scene ${s.index}: image is ${Math.floor(ppi)} PPI.`);if(a.opacity<=.01)issues.push(`Scene ${s.index}: artwork is hidden.`);if(s.image.reference!==book.characterSheet?.file)issues.push(`Scene ${s.index}: character reference is out of date.`);
    ctx.save();ctx.translate(a.x+a.w/2,a.y+a.h/2);ctx.rotate(a.rotation*Math.PI/180);ctx.scale(a.flip?-1:1,1);ctx.globalAlpha=a.opacity;ctx.filter=`brightness(${a.brightness}) contrast(${a.contrast}) saturate(${a.saturation}) blur(${a.blur}px)`;ctx.drawImage(im,-a.w/2,-a.h/2,a.w,a.h);ctx.restore();
   }else{issues.push(`Scene ${s.index}: illustration missing.`);ctx.fillStyle='#eaf0e2';ctx.fillRect(g.width*.09,g.height*.09,g.width*.82,g.height*.82);ctx.fillStyle='#8b9c7c';ctx.font='18px Georgia';ctx.fillText('Illustration awaiting generation',g.width*.16,g.height*.48);}
  }
  const layers=d.layers.filter(l=>l.side===p.side&&!l.hidden);if(p.scene&&(p.side==='text'||book.layout!=='facing')&&!layers.some(l=>l.kind==='text'&&l.text.trim()&&l.opacity>0))issues.push(`Scene ${s.index}: no visible story text.`);layers.forEach(l=>drawLayer(ctx,l,issues,`Page ${number}`,g.safe));
  const box=p.activityBox;if(box){ctx.save();ctx.strokeStyle=box.stroke;ctx.lineWidth=box.strokeWidth;ctx.beginPath();ctx.roundRect(box.x,box.y,box.w,box.h,box.radius);ctx.stroke();ctx.restore();}
 }else simple(ctx,p,issues);
 if(p.footer){const f=p.footer;ctx.fillStyle=f.color;ctx.font=`${f.size}px ${JSON.stringify(f.font)}`;ctx.textAlign=f.align;ctx.textBaseline='top';ctx.fillText(print?f.text:'DRAFT FOR REVIEW - NOT FOR PUBLICATION  |  '+f.text,f.x,f.y);}
 if(normalizeBookFormat(book).ink==='black'){const gray=canvas(c.width,c.height),gc=gray.getContext('2d');gc.filter='grayscale(1)';gc.drawImage(c,0,0);return gray;}
 return c;
}
async function cover(book,images,issues,print){
 const plan=coverPlan(book);if(!plan.available)return {bytes:null,spec:{available:false,issues:plan.issues,templateVerified:false}};const c=canvas(Math.round(plan.width*SCALE),Math.round(plan.height*SCALE)),ctx=c.getContext('2d');ctx.scale(SCALE,SCALE);
 for(const panel of plan.panels){ctx.fillStyle=panel.fill;ctx.fillRect(panel.x,panel.y,panel.w,panel.h);}
 const a=plan.image,im=a.asset?images.get(a.asset.file):null;
 if(im){const ratio=Math.max(a.w/im.naturalWidth,a.h/im.naturalHeight),sw=a.w/ratio,sh=a.h/ratio;ctx.drawImage(im,(im.naturalWidth-sw)/2,(im.naturalHeight-sh)/2,sw,sh,a.x,a.y,a.w,a.h);if(Math.min(im.naturalWidth/(a.w/72),im.naturalHeight/(a.h/72))<300)issues.push('Cover artwork: fewer than 300 source pixels per placed inch.');}
 for(const layer of plan.layers)drawLayer(ctx,layer,issues,'Cover '+layer.id.replace('cover-',''),false);
 const bar=plan.barcode;ctx.fillStyle='#ffffff';ctx.fillRect(bar.x,bar.y,bar.w,bar.h);
 if(!print){ctx.fillStyle='#996d45';ctx.font='9px "Source Sans 3"';ctx.textBaseline='top';ctx.textAlign='left';ctx.fillText('DRAFT COVER — VERIFY WITH KDP TEMPLATE',plan.backX+18,plan.height-18);}
 const pdf=await PDFDocument.create(),png=await pdf.embedPng(await blobBytes(c)),page=pdf.addPage([plan.width,plan.height]);page.drawImage(png,{x:0,y:0,width:plan.width,height:plan.height});
 return {bytes:await pdf.save(),spec:{available:true,binding:plan.binding,templateSupplied:plan.templateSupplied,widthInches:plan.width/72,heightInches:plan.height/72,spineInches:plan.spinePoints/72,spineText:false,barcode:'Reserved white area',templateVerified:false}};
}
export function makeMask(scene,strokes){if(!strokes?.length)return null;const c=canvas(scene.image.width,scene.image.height),ctx=c.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.lineCap='round';ctx.lineJoin='round';for(const s of strokes){ctx.globalCompositeOperation=s.mode==='paint'?'destination-out':'source-over';ctx.strokeStyle='#fff';ctx.fillStyle='#fff';ctx.lineWidth=s.width*c.width;ctx.beginPath();s.points.forEach(([x,y],i)=>i?ctx.lineTo(x*c.width,y*c.height):ctx.moveTo(x*c.width,y*c.height));ctx.stroke();for(const [x,y] of s.points){ctx.beginPath();ctx.arc(x*c.width,y*c.height,ctx.lineWidth/2,0,2*Math.PI);ctx.fill();}}return c.toDataURL('image/png').split(',')[1];}
export async function exportBook(book,pages,print=false,progress=()=>{}){
 pages=physicalPages(book);const format=normalizeBookFormat(book);const issues=exportIssues(book,pages);const packageAssets=sourceAssets(book);
 if(print&&issues.length)throw new Error('Print export blocked: '+issues.slice(0,6).join(' '));
 await ensureExportFonts(book,pages);
 const images=new Map(),files={};for(const s of book.scenes){if(s.image&&!images.has(s.image.file)){progress('Loading original artwork…');images.set(s.image.file,await loadImage(s.image.url));}}
 const pdf=await PDFDocument.create();pdf.setTitle(book.title);for(let i=0;i<pages.length;i++){progress(`Rendering page ${i+1} of ${pages.length}…`);const c=await renderPage(book,pages[i],i+1,images,issues,print),png=await pdf.embedPng(await blobBytes(c));const g=pages[i].geometry,page=pdf.addPage([g.pdfWidth,g.pdfHeight]);page.setTrimBox(g.offsetX,g.offsetY,g.trimWidth,g.trimHeight);page.setBleedBox(0,0,g.pdfWidth,g.pdfHeight);page.drawImage(png,{x:0,y:0,width:g.pdfWidth,height:g.pdfHeight});await new Promise(r=>setTimeout(r,0));}
 const coverFile=await cover(book,images,issues,print);const unique=[...new Set(issues)];if(print&&unique.length)throw new Error('Print export blocked: '+unique.slice(0,6).join(' '));
 files[print?'print-interior.pdf':'draft-interior.pdf']=await pdf.save();if(coverFile.bytes)files[print?format.binding+'-cover.pdf':'draft-cover.pdf']=coverFile.bytes;
 files['page-plan.json']=strToU8(JSON.stringify(pagePlan(book),null,2));files['cover-plan.json']=strToU8(JSON.stringify(coverPlan(book),null,2));const review=reviewPackage(book);files['review-records.json']=strToU8(JSON.stringify(review,null,2));files['review-sheet.txt']=strToU8(reviewSheet(review));
 const sourceBook={...book};delete sourceBook.reviewContext;files['book.json']=strToU8(JSON.stringify(sourceBook,null,2));files['manuscript.txt']=strToU8(book.title+'\n\n'+book.scenes.map(s=>`Scene ${s.index}\n${s.text}`).join('\n\n'));
 files['kdp-metadata.json']=strToU8(JSON.stringify(postingMetadata(book),null,2));
 files['kdp-posting-sheet.txt']=strToU8(postingSheet(book));
 files['preflight.json']=strToU8(JSON.stringify({pages:pages.length,trimInches:format.trim,pdfPageInches:[pages[0].geometry.pdfWidth/72,pages[0].geometry.pdfHeight/72],bleed:format.bleed,format,renderDpi:300,issues:unique,status:unique.length?'blocked':'automated_checks_passed_proof_review_required',cover:coverFile.spec,warnings:[...printFormatWarnings(book),'Confirm the cover with the current KDP template.','Review KDP Print Previewer and a physical proof.','Source layers remain editable in book.json; transparency and text are flattened in the PDF.','No PDF/X certification or professional CMYK soft proofing is claimed.']},null,2));
 for(const a of packageAssets){progress('Packaging original artwork…');const res=await fetch(a.url);if(!res.ok)throw new Error('Could not package original artwork: '+a.file);files['assets/'+a.file]=new Uint8Array(await res.arrayBuffer());}
 files['READ-ME.txt']=strToU8((print?'PRINT FILES FOR PREVIEWER AND PROOF REVIEW':'REVIEW PACKAGE - DO NOT PUBLISH THIS DRAFT')+`\n\nInterior: ${format.trim.join(' x ')} inch trim, ${format.bleed?'bleed':'no bleed'}, ${format.ink}. Cover: ${format.binding}; see cover-plan.json for exact dimensions and availability. Confirm the matching KDP template. Keep book.json and artwork originals for future editing. AI text/images require accurate disclosure. Nothing has been submitted to Amazon.`);const manifest={bookId:book.id,revision:book.revision,renderer:'shumi-browser-300dpi-v4-print-geometry',files:{}};for(const [name,bytes] of Object.entries(files)){const digest=await crypto.subtle.digest('SHA-256',bytes);manifest.files[name]={sha256:[...new Uint8Array(digest)].map(v=>v.toString(16).padStart(2,'0')).join(''),bytes:bytes.byteLength};}files['release-manifest.json']=strToU8(JSON.stringify(manifest,null,2));progress('Creating ZIP package…');return new Blob([zipSync(files,{level:6})],{type:'application/zip'});
}
