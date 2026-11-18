import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBook,options} from './core.mjs';
import {generateCharacterSheet,generateIllustration} from './openai.mjs';
import {imageRequestResolution,IMAGE_REQUEST_LIMITS} from '../public/image-resolution.js';
import {writingMetrics} from '../public/writing-metrics.js';
const key='offline-style-fixture-key',png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWb0AAAAASUVORK5CYII=','base64');
// Distinct header-valid fixture bytes test transport ordering; actual PNG
// decoding and source assets are covered by the native/reference import checks.
const stylePng=Buffer.from(png);stylePng.writeUInt32BE(2,16);
const book=()=>makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'ai'}));
const select=b=>{b.referenceStyle={id:'playground-picturebook',version:1,variant:'alternating'};return b;};
async function capture(run){const previous=globalThis.fetch,calls=[];globalThis.fetch=async(url,init)=>{calls.push({url,body:JSON.parse(init.body)});return new Response(JSON.stringify({data:[{b64_json:png.toString('base64')}]}),{status:200});};try{await run();return calls;}finally{globalThis.fetch=previous;}}
test('legacy image requests retain their one-reference behavior and fixed request sizes',async()=>{
 const b=book(),calls=await capture(async()=>{await generateCharacterSheet(b,key);await generateIllustration(b,b.scenes[0],key,png,'print');await generateIllustration(b,b.scenes[0],key,png);});
 assert.ok(calls[0].url.endsWith('/images/generations'));assert.equal(calls[0].body.images,undefined);assert.equal(calls[0].body.size,'1024x1024');assert.equal(calls[1].body.images.length,1);assert.equal(calls[1].body.size,'2560x2560');assert.equal(calls[2].body.size,'1024x1024');
});
test('visual-style references guide character rendering while canonical cast remains first for scene generation',async()=>{
 const b=select(book());b.format.bleed=true;Object.assign(b.scenes[0].design.image,{x:-9,y:-9,w:630,h:630});const before=structuredClone(b);
 const calls=await capture(async()=>{await generateCharacterSheet(b,key,stylePng);await generateIllustration(b,b.scenes[0],key,png,'print',stylePng);});assert.deepEqual(b,before);
 assert.equal(calls.length,2);assert.ok(calls[0].url.endsWith('/images/edits'));assert.deepEqual(calls[0].body.images,[{image_url:'data:image/png;base64,'+stylePng.toString('base64')}]);assert.match(calls[0].body.prompt,/not an existing cast reference/);assert.match(calls[0].body.prompt,/with adults remaining adults/);
 assert.equal(calls[1].body.images[0].image_url,'data:image/png;base64,'+png.toString('base64'));assert.equal(calls[1].body.images[1].image_url,'data:image/png;base64,'+stylePng.toString('base64'));assert.equal(calls[1].body.size,'2640x2640');
 for(const {body}of calls){assert.match(body.prompt,/Polished stylized 3D/);assert.match(body.prompt,/Ancient Near Eastern|ancient Near Eastern/);assert.match(body.prompt,/Collection (constraints|policy)/);assert.match(body.prompt,/No visible depiction of God/);assert.doesNotMatch(body.prompt,/Soft watercolor|soft watercolor/);assert.match(body.prompt,/lettering|No text/);}
 assert.match(calls[1].body.prompt,/Image 1 is the canonical CHARACTER reference/);assert.match(calls[1].body.prompt,/Image 2 is the VISUAL STYLE example only/);assert.match(calls[1].body.prompt,/"requestedSourcePixels":\[2640,2640\]/);assert.doesNotMatch(calls[1].body.prompt,/currently returns a square source/);
});
test('selected style with missing, corrupt or excessive PNG input fails before provider billing',async()=>{
 const b=select(book()),huge=Buffer.from(stylePng);huge.writeUInt32BE(9000,16);
 const calls=await capture(async()=>{for(const value of [undefined,null,Buffer.from('wrong'),huge,new Uint8Array(20*1024*1024+1)]){await assert.rejects(generateCharacterSheet(b,key,value),/No image request was sent/);await assert.rejects(generateIllustration(b,b.scenes[0],key,png,'draft',value),/No image request was sent/);}await assert.rejects(generateCharacterSheet(book(),key,stylePng),/Choose a supported/);});assert.equal(calls.length,0);
});
test('adaptive print requests obey edge, area, aspect and 16-pixel constraints and expose caps',()=>{
 const b=book();b.format.bleed=true;const scene=b.scenes[0];Object.assign(scene.design.image,{w:630,h:630});assert.equal(imageRequestResolution(b,scene,'print').size,'2640x2640');
 Object.assign(scene.design.image,{w:450,h:666});let value=imageRequestResolution(b,scene,'print');assert.equal(value.size,'1888x2784');assert.equal(value.capped,false);
 Object.assign(scene.design.image,{w:1440,h:1440});value=imageRequestResolution(b,scene,'print');assert.equal(value.size,'2880x2880');assert.equal(value.capped,true);
 for(const w of [1,20,72,320,504,612,630,850,1440,2880])for(const h of [1,21,90,500,648,1000,1440,2880]){Object.assign(scene.design.image,{w,h});const r=imageRequestResolution(b,scene,'print');assert.equal(r.width%16,0);assert.equal(r.height%16,0);assert.ok(Math.max(r.width,r.height)<=IMAGE_REQUEST_LIMITS.maxEdge);assert.ok(r.width*r.height>=IMAGE_REQUEST_LIMITS.minPixels);assert.ok(r.width*r.height<=IMAGE_REQUEST_LIMITS.maxPixels);assert.ok(Math.max(r.width/r.height,r.height/r.width)<=3);}
 assert.equal(imageRequestResolution(b,scene,'draft').size,'1024x1024');
});
test('measured narrow caption targets drive per-scene writing measurements',()=>{
 const b=select(book()),metrics=writingMetrics(b);assert.deepEqual(metrics.scenes[2].target,{min:10,max:16});assert.deepEqual(metrics.scenes[0].target,{min:25,max:40});assert.deepEqual(metrics.target,{min:10,max:40});b.referenceStyle.variant='full-image';assert.ok(writingMetrics(b).scenes.every(row=>row.target.min===25&&row.target.max===40));
});
