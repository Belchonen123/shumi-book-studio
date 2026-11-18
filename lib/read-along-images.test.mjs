import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options} from './core.mjs';
import {createReadingImage,buildReadAlongHtml} from '../public/read-along-export.js';
import {applyPageOperation} from '../public/page-sequence.js';

const asset={bytes:new Uint8Array([1,2,3]),type:'image/png'};
function canvasFixture({width=2560,height=1280,pngFallback=false,encodedBytes=8}={}){
 const seen={closed:0,canvases:[],encodings:[]},image={};
 const decodeImage=async blob=>{assert.equal(blob.type,'image/png');return {image,width,height,close:()=>seen.closed++};};
 const createCanvas=(w,h)=>{
  seen.canvases.push([w,h]);return {
   getContext(kind,settings){assert.equal(kind,'2d');assert.equal(settings.alpha,true);return {drawImage(...args){assert.deepEqual(args,[image,0,0,w,h]);seen.drawn=true;}};},
   async convertToBlob({type,quality}){seen.encodings.push({type,quality});if(pngFallback&&type==='image/webp')throw new Error('WebP not supported');return new Blob([new Uint8Array(encodedBytes)],{type});}
  };
 };
 return {seen,decodeImage,createCanvas};
}

test('portable derivative resizes proportionally to 1600px, preserves transparency and releases decoded image',async()=>{
 const f=canvasFixture(),before=[...asset.bytes],result=await createReadingImage(asset,f);
 assert.deepEqual(f.seen.canvases,[[1600,800]]);assert.deepEqual(f.seen.encodings,[{type:'image/webp',quality:.9}]);
 assert.equal(result.width,1600);assert.equal(result.height,800);assert.equal(result.type,'image/webp');assert.equal(f.seen.closed,1);assert.equal(f.seen.drawn,true);assert.deepEqual([...asset.bytes],before);
});

test('portable derivative does not upscale small images and uses transparent PNG when WebP encoding fails',async()=>{
 const f=canvasFixture({width:320,height:200,pngFallback:true}),result=await createReadingImage(asset,f);
 assert.deepEqual(f.seen.canvases,[[320,200]]);assert.equal(result.type,'image/png');assert.deepEqual(f.seen.encodings.map(x=>x.type),['image/webp','image/png']);assert.equal(f.seen.closed,1);
});

test('portable derivative checks decoded dimensions and encoded output and closes on failure',async()=>{
 const enormous=canvasFixture({width:64000,height:64000});await assert.rejects(createReadingImage(asset,enormous),/unsupported dimensions/);assert.equal(enormous.seen.canvases.length,0);assert.equal(enormous.seen.closed,1);
 const large=canvasFixture({encodedBytes:32});await assert.rejects(createReadingImage(asset,{...large,maxBytes:16}),/download size limit/);assert.equal(large.seen.closed,1);
});

const fixture=()=>makeBook(options({storyId:'tanakh-ruth',age:'5-7',style:'Soft watercolor',mode:'outline',layout:'overlay'}));
const renderPage=page=>page.scene?.image?'<img src="'+page.scene.image.url+'">':'';
const origin='http://127.0.0.1:4317';
const tinyFonts=url=>new Response('Fixture font or license',{headers:{'content-type':url.endsWith('.txt')?'text/plain':'font/ttf'}});

test('twelve print-sized sources can exceed 120MiB while the compressed edition stays bounded and originals unchanged',async()=>{
 const book=fixture(),sourceBytes=new Uint8Array(12_545_505),beforeGeometry=JSON.stringify(book.scenes.map(scene=>scene.design));
 book.scenes.forEach((scene,index)=>scene.image={url:'/assets/print-'+index+'.png',width:2560,height:2560});const before=JSON.stringify(book);let transforms=0;
 const result=await buildReadAlongHtml(book,{origin,renderPage,maxBytes:120*1024*1024,
  fetchImpl:async url=>url.includes('/assets/')?new Response(sourceBytes,{headers:{'content-type':'image/png','content-length':String(sourceBytes.length)}}):tinyFonts(url),
  imageTransformer:async(source,settings)=>{transforms++;assert.equal(source.bytes.length,12_545_505);assert.equal(settings.maxEdge,1600);assert.equal(settings.quality,.9);assert.ok(settings.maxBytes<=8*1024*1024);return {bytes:new Uint8Array(4096),type:'image/webp',width:1600,height:1600};}
 });
 assert.equal(transforms,12);assert.equal(result.assetCount,12);assert.ok(result.totalBytes>120*1024*1024);assert.ok(result.htmlBytes<2*1024*1024);assert.ok(result.embeddedBytes<100000);
 assert.equal(JSON.stringify(book),before);assert.equal(JSON.stringify(book.scenes.map(scene=>scene.design)),beforeGeometry);assert.ok(result.html.includes('data:image/webp;base64,'));assert.ok(result.html.includes('original illustrations and print files remain unchanged'));
});

test('source fetch limits reject oversized headers and bodies before transforming the image',async()=>{
 const book=fixture();book.scenes[0].image={url:'/assets/large.png'};let read=false,transformed=false;
 await assert.rejects(buildReadAlongHtml(book,{origin,renderPage,maxSourceImageBytes:16,fetchImpl:async()=>({ok:true,headers:new Headers({'content-type':'image/png','content-length':'17'}),arrayBuffer:async()=>{read=true;return new ArrayBuffer(17);}}),imageTransformer:async()=>{transformed=true;}}),/source asset.*download size limit/);
 assert.equal(read,false);assert.equal(transformed,false);
 await assert.rejects(buildReadAlongHtml(book,{origin,renderPage,maxSourceImageBytes:16,fetchImpl:async()=>new Response(new Uint8Array(17),{headers:{'content-type':'image/png'}}),imageTransformer:async()=>{transformed=true;}}),/source asset.*download size limit/);assert.equal(transformed,false);
});

test('shared artwork transforms once while final UTF8 HTML remains bounded after repeated page embedding',async()=>{
 const book=fixture();book.scenes.forEach(scene=>scene.image={url:'/assets/shared.png'});let transforms=0;
 await assert.rejects(buildReadAlongHtml(book,{origin,renderPage,maxBytes:60000,fetchImpl:async url=>url.includes('/assets/')?new Response(asset.bytes,{headers:{'content-type':'image/png'}}):tinyFonts(url),imageTransformer:async()=>{transforms++;return {bytes:new Uint8Array(4096),type:'image/webp'};}}),/after embedding/);
 assert.equal(transforms,1);assert.equal(book.scenes[0].image.url,'/assets/shared.png');
});

test('portable images follow visible custom placements and scene overrides even when original art is hidden',async()=>{
 for(const mode of ['custom','override']){
  let book=fixture();book.scenes[0].image={url:'/assets/hidden-original.png'};book.scenes[0].design.image.hidden=true;
  book.scenes[1].image={url:'/assets/unused.png'};book.scenes[1].design.image.hidden=true;
  if(mode==='custom')book=applyPageOperation(book,{type:'add',kind:'art',imageScene:1},{idFactory:()=> 'visible-custom'});
  else{const design=structuredClone(book.scenes[0].design);design.image.hidden=false;book=applyPageOperation(book,{type:'edit',id:'scene-1-art',design});}
  const before=JSON.stringify(book),fetched=[];
  const result=await buildReadAlongHtml(book,{origin,renderPage:page=>{const design=page.scene?.design||page.design,image=page.scene?.image||page.image;return page.side==='art'&&image&&!design.image.hidden?'<img src="'+image.url+'">':'';},fetchImpl:async url=>{if(url.includes('/assets/')){fetched.push(url);return new Response(asset.bytes,{headers:{'content-type':'image/png'}});}return tinyFonts(url);},imageTransformer:async()=>({bytes:new Uint8Array([4,5,6]),type:'image/webp'})});
  assert.deepEqual(fetched,[origin+'/assets/hidden-original.png']);assert.equal(result.assetCount,1);assert.match(result.html,/data:image\/webp;base64,/);assert.doesNotMatch(result.html,/\/assets\//);assert.equal(JSON.stringify(book),before);
 }
});

test('artwork omitted from the physical edition is not fetched for the portable reader',async()=>{
 const book=fixture();book.scenes[0].image={url:'/assets/unused-scene.png'};book.pageSequence=[{id:'title',source:'template',template:'title'}];const fetched=[];
 const result=await buildReadAlongHtml(book,{origin,renderPage:()=>'',fetchImpl:async url=>{fetched.push(url);return tinyFonts(url);},imageTransformer:async()=>{throw new Error('No artwork should be transformed.');}});
 assert.equal(result.assetCount,0);assert.ok(fetched.every(url=>url.includes('/fonts/')));
});
