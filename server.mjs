import http from 'node:http';
import {readFile,writeFile,mkdir,rename,readdir} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {catalog,collections} from './lib/catalog.mjs';
import {options,makeBook,preflight,styles} from './lib/core.mjs';
import {generateManuscript,generateIllustration,generateCharacterSheet,editArtwork,suggestText} from './lib/openai.mjs';
import {getKey} from './lib/credentials.mjs';
import {validateDesign} from './lib/design.mjs';
const run=promisify(execFile),root=path.dirname(fileURLToPath(import.meta.url));
const workspace=path.resolve(root,'../..'),data=path.join(workspace,'work/book-studio'),library=path.join(data,'library'),assets=path.join(data,'assets');
const port=Number(process.env.PORT||4317),envPath=path.join(workspace,'.env.local');
await Promise.all([mkdir(library,{recursive:true}),mkdir(assets,{recursive:true})]);
const idPattern=/^[0-9a-f-]{36}$/,locks=new Set(); let textBusy=false,imageJobs=0;
async function load(id){if(!idPattern.test(id))throw new Error('Invalid book ID.');return JSON.parse(await readFile(path.join(library,id+'.json'),'utf8'));}
async function save(book){const file=path.join(library,book.id+'.json'),tmp=file+'.'+randomUUID()+'.tmp';await writeFile(tmp,JSON.stringify(book,null,2));await rename(tmp,file);}
const json=(res,code,obj)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj));};
async function body(req){let n=0,parts=[];for await(const b of req){n+=b.length;if(n>262144)throw new Error('Request is too large.');parts.push(b);}return JSON.parse(Buffer.concat(parts).toString()||'{}');}
async function exportBook(book,type,print=false){const job=path.join(data,'exports',book.id+'-r'+book.revision+'-'+randomUUID());await mkdir(job,{recursive:true});const input=path.join(job,'book.json');await writeFile(input,JSON.stringify(book));const result=await run(process.env.PYTHON||'python',[path.join(root,'export_book.py'),input,job,assets,...(print?['print']:[])],{timeout:120000,maxBuffer:1024*1024,windowsHide:true});const info=JSON.parse(result.stdout.trim());if(info.blocked)throw new Error(info.error);return readFile(path.join(job,type==='pdf'?'draft-interior.pdf':print?'print-package.zip':'review-package.zip'));}
const server=http.createServer(async(req,res)=>{
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('Content-Security-Policy',"default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; frame-ancestors 'none'");
 const allowedHosts=[`127.0.0.1:${port}`,`localhost:${port}`];
 if(!allowedHosts.includes(req.headers.host)){json(res,403,{error:'Local access only.'});return;}
 if(req.headers.origin&&!allowedHosts.some(h=>req.headers.origin===`http://${h}`)){json(res,403,{error:'Cross-origin access is disabled.'});return;}
 if(req.headers['sec-fetch-site']==='cross-site'){json(res,403,{error:'Cross-site access is disabled.'});return;}
 let url;try{url=new URL(req.url,'http://127.0.0.1');}catch{json(res,400,{error:'Invalid URL.'});return;}
 const parts=url.pathname.split('/').filter(Boolean);
 try{
  if(req.method==='GET'&&url.pathname==='/api/health'){json(res,200,{status:'ok',aiConfigured:Boolean(await getKey(envPath)),textModel:'gpt-4.1-mini',imageModel:'gpt-image-2',localOnly:true});return;}
  if(req.method==='GET'&&url.pathname==='/api/catalog'){json(res,200,{catalog,collections,styles});return;}
  if(req.method==='GET'&&url.pathname==='/api/books'){
   const files=(await readdir(library)).filter(f=>/^[0-9a-f-]{36}\.json$/.test(f));
   const books=await Promise.all(files.map(async f=>JSON.parse(await readFile(path.join(library,f),'utf8'))));
   json(res,200,books.sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)).map(b=>({...b,preflight:preflight(b)})));return;
  }
  if(req.method==='POST'&&url.pathname==='/api/books'){
   if(textBusy){json(res,409,{error:'A manuscript is already generating. Wait for it to finish.'});return;}
   const o=options(await body(req));textBusy=true;
   try{const generated=o.mode==='ai'?await generateManuscript(o,await getKey(envPath)):null;const book=makeBook(o,generated);if(generated)book.generation={model:generated.model,usage:generated.usage};await save(book);json(res,201,{...book,preflight:preflight(book)});}finally{textBusy=false;}return;
  }
  if(parts[0]==='api'&&parts[1]==='books'&&idPattern.test(parts[2]||'')){
   const id=parts[2];
   if(req.method==='POST'&&parts[3]==='suggest'){
    const input=await body(req),book=await load(id),scene=book.scenes[Math.max(0,Math.min(11,Number(input.scene||1)-1))];let image=null;
    if(input.target==='characterEdit'&&book.characterSheet)image=await readFile(path.join(assets,book.characterSheet.file));if(input.target==='imageEdit'&&scene?.image)image=await readFile(path.join(assets,scene.image.file));
    json(res,200,await suggestText(book,await getKey(envPath),input.target,scene,String(input.current||'').slice(0,6000),image));return;
   }
   if(req.method==='GET'&&parts.length===3){const book=await load(id);json(res,200,{...book,preflight:preflight(book)});return;}
   if(req.method==='GET'&&parts[3]==='draft.pdf'){
    const bytes=await exportBook(await load(id),'pdf');res.writeHead(200,{'Content-Type':'application/pdf','Content-Disposition':'inline; filename="draft-interior.pdf"','Cache-Control':'no-store'});res.end(bytes);return;
   }
   if(req.method==='POST'&&parts[3]==='export'){
    const input=await body(req);const bytes=await exportBook(await load(id),'zip',input.print===true);res.writeHead(200,{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="book-package.zip"'});res.end(bytes);return;
   }
   if(req.method==='PATCH'&&parts.length===3){
    if(locks.has(id)){json(res,409,{error:'This book has an operation in progress.'});return;}locks.add(id);
    try{const input=await body(req),book=await load(id);if(input.revision!==book.revision){json(res,409,{error:'The book changed. Reopen it before saving.'});return;}
     if(!Array.isArray(input.scenes)||input.scenes.length!==12||input.scenes.some(s=>typeof s.text!=='string'||s.text.length<1||s.text.length>2400))throw new Error('Each of the 12 scenes needs text of 1-2400 characters.');
     if(typeof input.title!=='string'||input.title.trim().length<3||input.title.length>100)throw new Error('Title must have 3-100 characters.');
     const designs=input.scenes.map(s=>validateDesign(s.design));if(input.scenes.some(s=>typeof s.art!=='string'||s.art.length<3||s.art.length>2400))throw new Error('Illustration briefs must have 3–2400 characters.');
     const changed=book.title!==input.title||book.scenes.some((s,i)=>s.text!==input.scenes[i].text||s.art!==input.scenes[i].art||JSON.stringify(s.design)!==JSON.stringify(designs[i]))||book.metadata.author!==(input.author||'')||book.metadata.imprint!==(input.imprint||'')||book.metadata.description!==(input.description||book.metadata.description)||book.metadata.keywords.join('|')!==(input.keywords||book.metadata.keywords).join('|')||book.characterGuide!==(input.characterGuide||book.characterGuide);
     book.title=input.title.trim();book.scenes.forEach((s,i)=>{s.text=input.scenes[i].text;s.art=input.scenes[i].art;s.design=designs[i];});book.metadata.author=String(input.author||'').slice(0,120);book.metadata.imprint=String(input.imprint||'').slice(0,120);
     book.metadata.description=String(input.description||book.metadata.description).slice(0,4000);if(Array.isArray(input.keywords)&&input.keywords.length<=7)book.metadata.keywords=input.keywords.map(x=>String(x).slice(0,50));
     book.characterGuide=String(input.characterGuide||book.characterGuide).slice(0,6000);
     book.checks=changed?{editorial:false,tradition:false,rights:false,metadata:false}:Object.fromEntries(Object.keys(book.checks).map(k=>[k,input.checks?.[k]===true]));
     book.revision++;book.updatedAt=new Date().toISOString();book.history.push({at:book.updatedAt,action:changed?'Manuscript or credits edited; review marks reset':'Review marks updated'});await save(book);json(res,200,{...book,preflight:preflight(book)});
    }finally{locks.delete(id);}return;
   }
   if(req.method==='POST'&&parts[3]==='characters'){
    if(locks.has(id)||imageJobs>=2){json(res,409,{error:'An image operation is already running.'});return;}locks.add(id);imageJobs++;
    try{const book=await load(id),result=await generateCharacterSheet(book,await getKey(envPath));const name=book.id+'-characters-'+randomUUID()+'.png';await writeFile(path.join(assets,name),result.buffer);if(book.characterSheet)(book.characterHistory??=[]).push(book.characterSheet);book.characterSheet={file:name,url:'/assets/'+name,model:result.model,prompt:result.prompt,usage:result.usage,createdAt:new Date().toISOString()};book.revision++;book.updatedAt=new Date().toISOString();book.checks={editorial:false,tradition:false,rights:false,metadata:false};book.history.push({at:book.updatedAt,action:'Character reference sheet generated'});await save(book);json(res,200,{...book,preflight:preflight(book)});}finally{locks.delete(id);imageJobs--;}return;
   }
   if(req.method==='POST'&&['edit-characters','edit-image'].includes(parts[3])){
    if(locks.has(id)||imageJobs>=2){json(res,409,{error:'Another image operation is running. Please wait.'});return;}
    const input=await body(req),instruction=String(input.instruction||'').trim();if(instruction.length<4||instruction.length>2500)throw new Error('Describe the visual changes in 4–2500 characters.');
    const character=parts[3]==='edit-characters';if(!character&&(!Number.isInteger(input.scene)||input.scene<1||input.scene>12))throw new Error('Choose a scene.');
    if(!['draft','print'].includes(input.quality||'draft'))throw new Error('Choose an image quality.');locks.add(id);imageJobs++;
    try{const book=await load(id);if(input.revision!==book.revision){json(res,409,{error:'The book changed. Reopen it before editing artwork.'});return;}
     const scene=character?null:book.scenes[input.scene-1],source=character?book.characterSheet:scene.image;if(!source)throw new Error('Generate the original image first.');
     if(!character&&!book.characterSheet)throw new Error('Create the character reference first.');
     let maskBuffer=null;
     if(!character&&input.strokes?.length){
      if(!Array.isArray(input.strokes)||input.strokes.length>200||input.strokes.some(s=>!['paint','erase'].includes(s.mode)||!Number.isFinite(s.width)||s.width<.001||s.width>1||!Array.isArray(s.points)||s.points.length>4000||s.points.some(p=>!Array.isArray(p)||p.length!==2||p.some(v=>!Number.isFinite(v)||v<0||v>1))))throw new Error('Invalid selection mask.');
      const maskId=randomUUID(),maskJSON=path.join(data,maskId+'.json'),maskPNG=path.join(data,maskId+'.png');await writeFile(maskJSON,JSON.stringify({width:source.width,height:source.height,strokes:input.strokes}));await run(process.env.PYTHON||'python',[path.join(root,'make_mask.py'),maskJSON,maskPNG],{windowsHide:true,timeout:15000});maskBuffer=await readFile(maskPNG);
     }
     const result=await editArtwork(book,await getKey(envPath),instruction,await readFile(path.join(assets,source.file)),character?null:await readFile(path.join(assets,book.characterSheet.file)),maskBuffer,input.quality||'draft',character);
     const name=book.id+'-'+(character?'characters':scene.index)+'-'+randomUUID()+'.png';await writeFile(path.join(assets,name),result.buffer);
     const asset={file:name,url:'/assets/'+name,width:result.buffer.readUInt32BE(16),height:result.buffer.readUInt32BE(20),model:result.model,quality:input.quality||'draft',prompt:result.prompt,usage:result.usage,editInstruction:instruction,derivedFrom:source.file,masked:Boolean(maskBuffer),createdAt:new Date().toISOString()};
     if(character){(book.characterHistory??=[]).push(book.characterSheet);book.characterSheet=asset;}else{(scene.imageHistory??=[]).push(scene.image);asset.reference=book.characterSheet.file;scene.image=asset;}
     book.provenance.images='AI-generated / AI-edited artwork';book.checks={editorial:false,tradition:false,rights:false,metadata:false};book.revision++;book.updatedAt=new Date().toISOString();book.history.push({at:book.updatedAt,action:character?'Character sheet edited from instructions':`Scene ${scene.index} edited${maskBuffer?' with a selection mask':''}`});await save(book);json(res,200,{...book,preflight:preflight(book)});
    }finally{locks.delete(id);imageJobs--;}return;
   }
   if(req.method==='POST'&&parts[3]==='restore-image'){
    if(locks.has(id)){json(res,409,{error:'This book has an operation in progress.'});return;}locks.add(id);
    try{const input=await body(req),book=await load(id);if(input.revision!==book.revision)throw new Error('Reopen the book before restoring a version.');const character=input.character===true;const scene=character?null:book.scenes[Number(input.scene)-1];if(!character&&!scene)throw new Error('Invalid scene.');const versions=character?(book.characterHistory||[]):(scene.imageHistory||[]),asset=versions.find(a=>a.file===input.file);if(!asset)throw new Error('Image version not found.');if(character){versions.push(book.characterSheet);book.characterSheet={...asset};}else{versions.push(scene.image);scene.image={...asset};}book.checks={editorial:false,tradition:false,rights:false,metadata:false};book.revision++;book.updatedAt=new Date().toISOString();book.history.push({at:book.updatedAt,action:'Previous image version restored'});await save(book);json(res,200,{...book,preflight:preflight(book)});}finally{locks.delete(id);}return;
   }
   if(req.method==='POST'&&parts[3]==='illustrate'){
    if(locks.has(id)||imageJobs>=2){json(res,409,{error:'An illustration is already generating. Wait for it to finish.'});return;}
    const input=await body(req);if(!Number.isInteger(input.scene)||input.scene<1||input.scene>12)throw new Error('Choose a scene from 1 to 12.');
    locks.add(id);imageJobs++;
    try{const book=await load(id),scene=book.scenes[input.scene-1];if(input.revision!==book.revision){json(res,409,{error:'The book changed. Reopen it before generating artwork.'});return;}
     if(!book.characterSheet)throw new Error('Generate the character reference sheet first.');
     if(!['draft','print'].includes(input.quality))throw new Error('Choose draft or print image quality.');
     const result=await generateIllustration(book,scene,await getKey(envPath),await readFile(path.join(assets,book.characterSheet.file)),input.quality);const name=book.id+'-'+scene.index+'-'+randomUUID()+'.png';await writeFile(path.join(assets,name),result.buffer);
     if(result.buffer.readUInt32BE(0)!==0x89504e47)throw new Error('Expected PNG output.');
     if(scene.image)(scene.imageHistory??=[]).push(scene.image);
     scene.image={file:name,url:'/assets/'+name,width:result.buffer.readUInt32BE(16),height:result.buffer.readUInt32BE(20),reference:book.characterSheet.file,model:result.model,quality:input.quality,prompt:result.prompt,usage:result.usage,createdAt:new Date().toISOString()};
     book.provenance.images='AI-generated concepts';book.checks={editorial:false,tradition:false,rights:false,metadata:false};book.revision++;book.updatedAt=new Date().toISOString();book.history.push({at:book.updatedAt,action:`Scene ${scene.index} illustration generated`});await save(book);json(res,200,{...book,preflight:preflight(book)});
    }finally{locks.delete(id);imageJobs--;}return;
   }
  }
  if(req.method==='GET'&&parts[0]==='assets'&&parts.length===2&&/^[0-9a-f-]+(?:characters-)?[0-9a-f-]+\.png$/.test(parts[1])){res.writeHead(200,{'Content-Type':'image/png'});res.end(await readFile(path.join(assets,parts[1])));return;}
  const staticFiles={'/':'index.html','/app.js':'app.js','/editor.js':'editor.js','/editor.css':'editor.css','/style.css':'style.css','/blueprint.html':'blueprint.html'};
  if(req.method==='GET'&&staticFiles[url.pathname]){const file=staticFiles[url.pathname];res.writeHead(200,{'Content-Type':file.endsWith('.css')?'text/css':file.endsWith('.js')?'text/javascript':'text/html; charset=utf-8','Cache-Control':'no-cache'});res.end(await readFile(path.join(root,'public',file)));return;}
  if(req.method==='GET'&&url.pathname==='/blueprint.pdf'){res.writeHead(200,{'Content-Type':'application/pdf'});res.end(await readFile(path.join(workspace,'outputs','Shumi-Publishing-Blueprint.pdf')));return;}
  json(res,404,{error:'Not found.'});
 }catch(err){if(!res.headersSent)json(res,err.code==='ENOENT'?404:400,{error:err.code==='ENOENT'?'The requested file is not available.':err.name==='TimeoutError'?'The request timed out. It may still be billable; no automatic retry was made.':err.message});else res.end();}
});
server.listen(port,'127.0.0.1',()=>console.log(`Shumi Book Studio: http://127.0.0.1:${port}`));
