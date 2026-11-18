import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {makeBook,options} from './core.mjs';
import {physicalPages,pagePlan} from '../public/page-model.js';
import {renderPage,ensureExportFonts} from '../public/cloud-export.js';
import {coverPlan,defaultCoverDesign} from '../public/cover-model.js';

const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const work=path.resolve(app,'../../work/page-model-regression');
function book(layout='facing'){
 const b=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout,title:'Ruth {{age}} — a shared page plan'}));
 b.metadata.author='Page Model QA';b.metadata.imprint='Test Imprint';b.parentNote='Keep the same caregiver note in every format.';
 b.discussion=['Who showed care?','What can we notice together?'];return b;
}

test('physical page order, blank backs, footers and activity geometry are canonical',()=>{
 for(const layout of ['facing','overlay','single']){
  const b=book(layout),before=JSON.stringify(b),pages=physicalPages(b);
  assert.equal(pages.length,layout==='overlay'?24:32);
  assert.deepEqual(pages.map(p=>p.number),Array.from({length:pages.length},(_,i)=>i+1));
  assert.equal(pages[0].title,b.title,'Replacement text must not be interpreted as another template.');
  assert.ok(pages.find(p=>p.id==='edition').text.includes(b.metadata.imprint));
  for(const p of pages){
   if(p.scene)assert.equal(p.scene,b.scenes[p.sceneIndex]);
   if(p.blank){assert.equal(p.background,'#ffffff');assert.equal(p.footer,null);assert.deepEqual(p.layers,[]);}
   else assert.equal(p.footer.text,String(p.number));
   if(p.activity){assert.ok(p.activityBox);assert.equal(p.layers[1].text,p.text);assert.ok(p.layers[1].y+p.layers[1].h<=p.activityBox.y);}
  }
  if(layout==='single'){assert.deepEqual(pages.filter(p=>p.blank).map(p=>p.number),[4,...Array.from({length:12},(_,i)=>6+i*2)]);assert.ok(pages.filter(p=>p.scene).every(p=>p.number%2===1));}
  if(layout==='facing')assert.deepEqual(pages.filter(p=>p.scene).slice(0,4).map(p=>[p.number,p.side]),[[4,'text'],[5,'art'],[6,'text'],[7,'art']]);
  assert.equal(JSON.stringify(b),before,'Page compilation must not mutate saved or unsaved content.');
 }
 assert.throws(()=>physicalPages({...book(),layout:'unsupported'}),/supported page layout/);
});

test('canonical page numbers fit inside the half-inch safe guide below default artwork',()=>{
 for(const layout of ['facing','overlay','single']){
  const b=book(layout),artBottom=b.scenes[0].design.image.y+b.scenes[0].design.image.h;
  for(const page of physicalPages(b)){
   if(page.blank){assert.equal(page.footer,null);continue;}
   const footer=page.footer;
   assert.ok(footer.y>=artBottom+footer.size,'Leave a visible gap between default artwork and the page number.');
   assert.ok(footer.y+footer.size*1.2<=page.height-36,'Include the reader line height inside the 0.5-inch safe guide.');
   assert.equal(footer.x,page.width/2);
  }
 }
});

test('Python and JavaScript compile identical full content and geometry for every layout',async()=>{
 await mkdir(work,{recursive:true});
 for(const layout of ['facing','overlay','single']){
  const b=book(layout);if(layout==='single'){b.metadata.author='  ';b.metadata.imprint='';b.discussion=[];}
  const source=path.join(work,layout+'.json');await writeFile(source,JSON.stringify(b));
  const result=spawnSync(process.env.PYTHON||'python',[path.join(app,'export_book.py'),source,path.join(work,'out'),path.join(work,'assets'),'--page-plan-only'],{encoding:'utf8',timeout:30000,maxBuffer:5_000_000});
  assert.equal(result.status,0,result.stderr);assert.deepEqual(JSON.parse(result.stdout),pagePlan(b));
 }
});

test('browser renderer uses canonical supplement text, activity frame, white blanks and hidden layers',async()=>{
 const original=globalThis.document;let calls=[];
 function ctx(){return new Proxy({measureText:s=>({width:s.length*3}),fillText:(...args)=>calls.push(['text',...args]),fillRect(...args){calls.push(['fill',this.fillStyle,...args]);},roundRect:(...args)=>calls.push(['activity',...args])},{get:(target,key)=>key in target?target[key]:()=>{}});}
 globalThis.document={createElement:()=>({getContext:()=>ctx()})};
 try{
  const b=book('single'),pages=physicalPages(b),activity=pages.find(p=>p.activity);
  await renderPage(b,activity,999,new Map(),[],true);
  const text=calls.filter(x=>x[0]==='text').map(x=>x[1]).join(' ').replace(/\s+/g,' ');
  assert.equal(text,(activity.title+' '+activity.text+' '+activity.number).replace(/\s+/g,' '));
  assert.deepEqual(calls.find(x=>x[0]==='text'&&x[1]===String(activity.number)).slice(2),[activity.footer.x,activity.footer.y],'Browser export must use the canonical safe footer coordinates.');
  assert.deepEqual(calls.find(x=>x[0]==='activity').slice(1),[54,315,504,235,5]);
  calls=[];await renderPage(b,pages.find(p=>p.blank),999,new Map(),[],true);assert.equal(calls.filter(x=>x[0]==='text').length,0);assert.equal(calls.filter(x=>x[0]==='activity').length,0);assert.ok(calls.filter(x=>x[0]==='fill').every(x=>x[1]==='#ffffff'));
  b.scenes[0].design.image.hidden=true;b.scenes[0].design.layers[0].hidden=true;calls=[];const issues=[];await renderPage(b,physicalPages(b).find(p=>p.scene),5,new Map(),issues,true);
  assert.ok(issues.some(x=>x.includes('artwork is hidden')));assert.ok(issues.some(x=>x.includes('no visible story text')));assert.equal(calls.filter(x=>x[0]==='text').length,1,'Only the canonical footer remains.');
 }finally{globalThis.document=original;}
});

test('missing bundled font faces stop browser export before substituted typography is measured',async()=>{
 const original=globalThis.document;const loaded=[];globalThis.document={fonts:{load:async css=>{loaded.push(css);return [];},check:()=>true}};
 try{await assert.rejects(ensureExportFonts(book(),physicalPages(book())),/Required font Source Serif 4 is unavailable/);assert.ok(loaded.length);}
 finally{globalThis.document=original;}
});

test('browser text rendering quotes numbered font family names for every weight and style',async()=>{
 const original=globalThis.document,painted=[],assigned=[];
 const context=new Proxy({measureText:s=>({width:s.length*3}),fillText(text){painted.push({text,font:this.font});}},{
  get:(target,key)=>key in target?target[key]:()=>{},
  set(target,key,value){if(key==='font'){assigned.push(value);if(/Source (Serif 4|Sans 3)/.test(value))assert.match(value,/px "Source (Serif 4|Sans 3)"$/,'Unquoted numeric family names are invalid Canvas font shorthand.');}target[key]=value;return true;}
 });
 globalThis.document={createElement:()=>({getContext:()=>context})};
 try{
  for(const [bold,italic] of [[false,false],[true,false],[false,true],[true,true]]){
   const b=book(),activity=physicalPages(b).find(p=>p.activity);painted.length=0;
   for(const layer of activity.layers){layer.bold=bold;layer.italic=italic;}
   await renderPage(b,activity,activity.number,new Map(),[],true);
   for(const layer of activity.layers){
    const expected=`${italic?'italic ':''}${bold?'bold ':''}${layer.size}px ${JSON.stringify(layer.font)}`;
    assert.ok(painted.some(item=>item.font===expected),'Rendered text must retain '+expected);
   }
  }
  assert.ok(assigned.some(font=>font.includes('"Source Serif 4"')));
  assert.ok(assigned.some(font=>font.includes('"Source Sans 3"')));
 }finally{globalThis.document=original;}
});

test('Python and browser cover plans match editable geometry, bound copy and selected source image',async()=>{
 await mkdir(work,{recursive:true});
 for(const layout of ['facing','overlay']){
  const b=book(layout);b.coverDesign=defaultCoverDesign();b.coverDesign.image.scene=3;b.coverDesign.image.x=40;b.coverDesign.colors.front='#336699';b.coverDesign.font='Source Sans 3';b.coverDesign.textBoxes[0].align='center';b.scenes[2].image={file:'selected-cover.png',width:2600,height:2600};
  const source=path.join(work,'cover-'+layout+'.json');await writeFile(source,JSON.stringify(b));const result=spawnSync(process.env.PYTHON||'python',[path.join(app,'export_book.py'),source,path.join(work,'out'),path.join(work,'assets'),'--cover-plan-only'],{encoding:'utf8',timeout:30000,maxBuffer:5_000_000});
  assert.equal(result.status,0,result.stderr);assert.deepEqual(JSON.parse(result.stdout),coverPlan(b));
 }
});
