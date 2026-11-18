import test from 'node:test';
import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {generateCharacterSheet,generateIllustration,editArtwork,generateManuscript,suggestText} from './openai.mjs';
import {options,makeBook} from './core.mjs';

const key='test-only-fake-api-key-for-offline-tests';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWb0AAAAASUVORK5CYII=','base64');
const opts=()=>options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'ai',layout:'facing'});
const book=()=>makeBook(opts());
async function mockFetch(fn,run){const previous=globalThis.fetch;globalThis.fetch=fn;try{return await run();}finally{globalThis.fetch=previous;}}
const response=value=>new Response(JSON.stringify(value),{status:200,headers:{'Content-Type':'application/json'}});

test('scene and edit payloads carry actual reference bytes and selected mask',async()=>{
 const calls=[];
 await mockFetch(async(url,init)=>{assert.ok(url.startsWith('https://api.openai.com/v1/'));calls.push({url,body:JSON.parse(init.body)});return response({data:[{b64_json:png.toString('base64')}]});},async()=>{
  const b=book(),scene=b.scenes[0];
  await generateIllustration(b,scene,key,png,'print');
  await editArtwork(b,key,'Warm the sky',png,png,png,'draft',false);
 });
 assert.equal(calls[0].body.size,'2560x2560');
 assert.equal(calls[0].body.images[0].image_url,'data:image/png;base64,'+png.toString('base64'));
 assert.equal(calls[1].body.images.length,2);
 assert.equal(calls[1].body.mask.image_url,calls[1].body.images[0].image_url);
});

test('corrupt image responses and impossible dimensions fail before assets can be saved',async()=>{
 const corrupt=Buffer.from('not an image');
 const impossible=Buffer.from(png);impossible.writeUInt32BE(100000,16);
 for(const bytes of [corrupt,impossible])await mockFetch(async()=>response({data:[{b64_json:bytes.toString('base64')}]}),async()=>{
  await assert.rejects(generateCharacterSheet(book(),key),/Nothing was saved/);
 });
});

test('incomplete manuscript metadata is rejected instead of creating an unusable book',async()=>{
 const valid={scenes:Array.from({length:12},()=>({text:'Ruth helped Naomi.',art:'Ruth walks beside Naomi.',source:'Ruth 1'})),parentNote:'An original retelling.',discussion:['What happened?','Who helped?','How can we help?'],characterGuide:'Ruth wears a blue shawl.',description:'A gentle retelling about kindness.',keywords:['ruth story','kindness','family read aloud','harvest story','bible picture book','young readers','tanakh']};
 for(const value of [valid,{...valid,discussion:null},{...valid,keywords:['too few']},{...valid,characterGuide:'x'.repeat(6001)}]){
  await mockFetch(async()=>response({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(value)}]}],model:'offline-test'}),async()=>{
   if(value===valid)assert.equal((await generateManuscript(opts(),key)).scenes.length,12);
   else await assert.rejects(generateManuscript(opts(),key),/Nothing was saved/);
  });
 }
});

test('ambiguous provider failures do not retry or echo credentials',async()=>{
 for(const failure of [Object.assign(new Error(key),{name:'TimeoutError'}),new Error(key)]){
  let calls=0;
  await mockFetch(async()=>{calls++;throw failure;},async()=>{
   await assert.rejects(generateCharacterSheet(book(),key),error=>!error.message.includes(key)&&/No automatic retry/.test(error.message));
  });
  assert.equal(calls,1);
 }
});

test('manuscript craft planning stays in one request and validates before being saved',async()=>{
 const craft={storyPromise:'A child hears how shared work creates belonging.',emotionalArc:'Uncertainty becomes connection through concrete help.',readAloudNotes:'Pause after discoveries; keep dialogue warm.',scenePurposes:Array.from({length:12},(_,i)=>'Scene '+(i+1)+' changes what Ruth can do next.')};
 const draft={scenes:Array.from({length:12},()=>({text:'Ruth helped Naomi.',art:'Ruth walks beside Naomi.',source:'Ruth 1'})),parentNote:'Original retelling.',discussion:['Who helped?','What changed?','What did you notice?'],characterGuide:'Ruth wears a blue shawl.',description:'A gentle story.',keywords:['ruth','kindness','family','harvest','bible','children','tanakh'],storyCraft:craft};let calls=0;
 await mockFetch(async(url,init)=>{calls++;const payload=JSON.parse(init.body);assert.equal(payload.model,'gpt-4.1-mini');assert.match(payload.input,/character want/);assert.match(payload.input,/connect it causally/);assert.match(payload.input,/Edit the prose aloud/);assert.match(payload.input,/Never fabricate scripture/);return response({status:'completed',model:'offline-test',output:[{content:[{type:'output_text',text:JSON.stringify(draft)}]}]});},async()=>{const generated=await generateManuscript(opts(),key);assert.deepEqual(makeBook(opts(),generated).storyCraft,craft);});assert.equal(calls,1);
 draft.storyCraft={...craft,scenePurposes:['too few']};await mockFetch(async()=>response({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(draft)}]}]}),()=>assert.rejects(generateManuscript(opts(),key),/craft notes/));
});

test('scene rewriting uses instructions and source context, returns a proposal, and never mutates the book',async()=>{
 const b=book(),before=structuredClone(b),scene=b.scenes[0];scene.source='Ruth 1:16';before.scenes[0].source=scene.source;let calls=0;
 await mockFetch(async(url,init)=>{calls++;const payload=JSON.parse(init.body),prompt=payload.input[0].content[0].text;assert.equal(payload.model,'gpt-4.1-mini');assert.match(prompt,/Ruth 1:16/);assert.match(prompt,/Make the rhythm gentler/);assert.match(prompt,/Preserve the source events/);assert.match(prompt,/Current draft text.*Selected words/);return response({status:'completed',model:'offline-test',output:[{content:[{type:'output_text',text:'Ruth took one steady step beside Naomi.'}]}]});},async()=>{const result=await suggestText(b,key,'sceneText',scene,'Selected words',null,'Make the rhythm gentler');assert.equal(result.suggestion,'Ruth took one steady step beside Naomi.');assert.deepEqual(b,before);});assert.equal(calls,1);
 await mockFetch(async()=>{throw new Error('Invalid input must not call the provider');},()=>assert.rejects(suggestText(b,key,'sceneText',scene,scene.text,null,''),/describe the edit/));
 for(const output of ['', 'x'.repeat(2401)])await mockFetch(async()=>response({status:'completed',output:[{content:[{type:'output_text',text:output}]}]}),()=>assert.rejects(suggestText(b,key,'sceneText',scene,scene.text,null,'Shorten this scene'),/not changed/));
});
