// Synthetic, local, no-network export regression. Never loads or changes user books.
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {PDFDocument} from 'pdf-lib';
import {normalizeBookFormat,pageGeometry} from '../public/book-format.js';
import {coverGeometry} from '../public/cover-model.js';
const app=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..'),work=path.resolve(app,'../../work/print-geometry'),assets=path.join(work,'assets');await mkdir(assets,{recursive:true});
const py=process.env.PYTHON||'python';
function run(args){const r=spawnSync(py,args,{encoding:'utf8',timeout:60000,maxBuffer:2e6});assert.equal(r.status,0,r.stderr+' '+r.stdout);return r.stdout;}
run(['-c',"from PIL import Image,ImageDraw;import sys;im=Image.new('RGB',(3600,3600),'#d6e3c8');d=ImageDraw.Draw(im);d.ellipse((700,700,2900,2900),fill='#edc260');d.rectangle((0,3000,3600,3600),fill='#2d6559');im.save(sys.argv[1])",path.join(assets,'fixture-art.png')]);
const cases=[{id:'portrait-bleed',trim:[6,9],bleed:true},{id:'landscape',trim:[8.25,6]},{id:'custom',trim:[4.25,8.4]},{id:'black-cream',trim:[5,8],ink:'black',paper:'cream'},{id:'hardcover-template',trim:[8.25,11],binding:'hardcover',template:true},{id:'hardcover-missing-template',trim:[6,9],binding:'hardcover'}];
const evidence=[];
for(const config of cases){
 const format=normalizeBookFormat({...config,pages:2});delete format.id;delete format.template;
 if(config.template)format.coverTemplate={trim:[...format.trim],pages:2,ink:format.ink,paper:format.paper,panelWidth:8.375,panelHeight:11.25,wrap:.51,hinge:.4,spine:.3};
 const g=pageGeometry(format),design={background:'#fffdf5',image:{hidden:false,locked:false,aspectLocked:false,x:-9,y:-9,w:g.width+18,h:g.height+18,rotation:0,opacity:1,brightness:1,contrast:1,saturation:1,blur:0,flip:false},layers:[{id:'caption',kind:'text',side:'art',text:'SYNTHETIC FORMAT FIXTURE\n'+config.id,x:36,y:g.height*.73,w:g.width-72,h:80,size:16,font:'Source Sans 3',padding:12,align:'center',rotation:0,opacity:1,fill:'#fffdf5',fillOpacity:.94,color:'#214c40',bold:false,italic:false}]};
 const b={id:'format-fixture-'+config.id,revision:1,title:'Format geometry fixture',mode:'ai',collection:'fixture',reference:'Synthetic software checks',age:'5-7',layout:'overlay',format,characterSheet:{file:'fixture-art.png',width:3600,height:3600},metadata:{author:'Software test fixture',imprint:'Local test',description:'Synthetic geometry and rendering check.',keywords:[],series:'Local verification'},checks:{},provenance:{text:'Synthetic test content',images:'Programmatic test graphic'},scenes:[{index:1,text:'Synthetic test content.',art:'Programmatic test graphic',source:'Fixture',image:{file:'fixture-art.png',width:3600,height:3600,reference:'fixture-art.png'},design}],pageSequence:[{id:'right',source:'scene',scene:1,side:'art'},{id:'left',source:'custom',imageScene:1,design:structuredClone(design)}]};
 const source=path.join(work,config.id+'.json'),out=path.join(work,config.id);await writeFile(source,JSON.stringify(b));const result=JSON.parse(run([path.join(app,'export_book.py'),source,out,assets]));assert.equal(result.blocked,false);assert.equal(result.pages,2);
 const pdf=await PDFDocument.load(await readFile(path.join(out,'draft-interior.pdf')));assert.equal(pdf.getPageCount(),2);
 for(const [index,page] of pdf.getPages().entries()){const geom=pageGeometry(format,index+1);for(const [actual,expected] of [[page.getWidth(),geom.pdfWidth],[page.getHeight(),geom.pdfHeight],[page.getTrimBox().x,geom.offsetX],[page.getTrimBox().y,geom.offsetY],[page.getTrimBox().width,geom.trimWidth],[page.getTrimBox().height,geom.trimHeight]])assert.ok(Math.abs(actual-expected)<.00001,config.id+' PDF box mismatch');}
 const cg=coverGeometry(b),report=JSON.parse(await readFile(path.join(out,'preflight.json'),'utf8'));assert.equal(report.cover.available,cg.available);if(cg.available){const cover=await PDFDocument.load(await readFile(path.join(out,'draft-cover.pdf')));assert.ok(Math.abs(cover.getPage(0).getWidth()-cg.width)<.001);assert.ok(Math.abs(cover.getPage(0).getHeight()-cg.height)<.001);}
 evidence.push({id:config.id,pages:2,pdfPoints:[g.pdfWidth,g.pdfHeight],trimPoints:[g.width,g.height],coverAvailable:cg.available,reviewIssues:report.issues});
}
await writeFile(path.join(work,'verification.json'),JSON.stringify({synthetic:true,paidRequests:0,cases:evidence},null,2));console.log(JSON.stringify({passed:evidence.length,work}));
