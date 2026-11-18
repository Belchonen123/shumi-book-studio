import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {renderPage} from '../public/cloud-export.js';
import {pageGeometry,resizeDesign} from '../public/book-format.js';

test('browser renders editable rounded caption backgrounds and leaves ellipses unchanged',async()=>{
 const calls=[],previous=globalThis.document,ctx=new Proxy({roundRect:(...args)=>calls.push(['rounded',...args]),ellipse:(...args)=>calls.push(['ellipse',...args]),measureText:text=>({width:text.length*5})},{get:(object,key)=>object[key]||(()=>{})});globalThis.document={createElement:()=>({getContext:()=>ctx})};
 try{
  const base={x:40,y:50,w:200,h:100,rotation:0,opacity:1,fill:'#fffbef',fillOpacity:.89,side:'art'},layers=[{...base,id:'caption',kind:'text',text:'An editable caption',size:18,font:'Source Sans 3',padding:12,align:'center',color:'#173b45',radius:15},{...base,id:'shape',kind:'rect',radius:999},{...base,id:'ellipse',kind:'ellipse',radius:999}],format={trim:[8.5,8.5],pages:24},g=pageGeometry(format),design={background:'#ffffff',image:{hidden:true},layers};
  await renderPage({format,layout:'overlay'}, {kind:'custom',number:1,width:g.width,height:g.height,geometry:g,background:design.background,design,side:'art'},1,new Map(),[],true);
  assert.deepEqual(calls.filter(x=>x[0]==='rounded'),[['rounded',0,0,200,100,15],['rounded',0,0,200,100,50]]);assert.equal(calls.filter(x=>x[0]==='ellipse').length,1);
 }finally{globalThis.document=previous;}
});

test('Python caption renderer preserves transparent corners and exact fill opacity',()=>{
 const filename=fileURLToPath(new URL('../export_book.py',import.meta.url));
 const script=`import ast,sys
from PIL import Image,ImageDraw,ImageFont
source=ast.parse(open(sys.argv[1],encoding='utf-8').read());function=next(node for node in source.body if isinstance(node,ast.FunctionDef) and node.name=='text_layer')
scope={'Image':Image,'ImageDraw':ImageDraw,'S':1,'issues':[],'font':lambda *args:ImageFont.load_default(),'lines_for':lambda *args:[]}
exec(compile(ast.Module(body=[function],type_ignores=[]),'<renderer>','exec'),scope)
base={'kind':'text','w':200,'h':100,'fill':'#fffbef','fillOpacity':.89,'opacity':1,'radius':15,'size':18,'padding':12,'text':''}
image=scope['text_layer'](base)
assert image.getpixel((0,0))[3]==0
assert image.getpixel((100,50))==(255,251,239,227)
assert scope['text_layer']({**base,'radius':0}).getpixel((0,0))[3]==227
assert scope['text_layer']({**base,'kind':'ellipse','radius':999}).getpixel((0,0))[3]==0
print('Rounded caption pixels passed')`;
 const r=spawnSync(process.env.PYTHON||'python',['-c',script,filename],{encoding:'utf8',timeout:10000});assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/pixels passed/);
});

test('trim conversion scales editable caption corner radii with typography',()=>{
 const result=resizeDesign({layers:[{id:'caption',x:25,y:584,w:670,h:112,size:20,radius:15}]},{trim:[10,10]},{trim:[8.5,8.5]});assert.equal(result.design.layers[0].radius,12.75);assert.equal(result.design.layers[0].size,17);
});
