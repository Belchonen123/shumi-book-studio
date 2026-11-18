import test from 'node:test';
import assert from 'node:assert/strict';
import {sourceGrounding,sourceReferenceIssues,sourceGroundingPrompt,sourceCoverage} from './source-grounding.mjs';
import {catalog} from './catalog.mjs';
import {generateManuscript,generateIllustration} from './openai.mjs';
import {options} from './core.mjs';
const story={id:'tanakh-ruth'};
test('Ruth source bounds reject the actual live-run hallucination and reversed/out-of-range passages',()=>{
 for(const source of ['Ruth 1:19,30','Ruth 5:1','Ruth 2:24','Ruth 3:19','Ruth 4:23','Ruth 2:18-17','Ruth 2:3-1:4','Ruth 0','Ruth 1:0','Genesis 1:1'])assert.equal(sourceReferenceIssues(story,[{source}]).length,1,source);
 for(const source of ['Ruth 1:6-18','Ruth 1:19–22','Ruth 1-4','Ruth 2:17-18; 2:23','Ruth 1:19,22','Ruth 1:22-2:3','Ruth 4:13-17'])assert.deepEqual(sourceReferenceIssues(story,[{source}]),[],source);
});
test('bounded packet is shared by both collections without pretending other books were checked',()=>{
 assert.deepEqual(sourceGrounding({id:'christian-ruth'}),sourceGrounding(story));assert.equal(sourceGrounding({id:'tanakh-daniel'}),null);
 assert.match(sourceGroundingPrompt(story),/AWAKENS/);assert.match(sourceGroundingPrompt(story),/BEFORE/);assert.match(sourceGroundingPrompt(story),/not a license or approval/);
});
test('generation rejects invalid Ruth citations before a book can advance to reference or illustration',async()=>{
 const prior=globalThis.fetch;let calls=0;
 const value={scenes:Array.from({length:12},()=>({text:'Ruth gathered barley.',art:'A barley field.',source:'Ruth 2:2-3'})),parentNote:'Read together.',characterGuide:'Ruth and Naomi.',description:'A retelling.',discussion:['What changed?','Who helped?','What did you notice?'],keywords:Array(7).fill('Ruth'),storyCraft:null};value.scenes[2].source='Ruth 1:19,30';
 globalThis.fetch=async(url,init)=>{calls++;assert.ok(url.endsWith('/responses'));assert.match(JSON.parse(init.body).input,/Chapter 1 has only 22 verses/);return new Response(JSON.stringify({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(value)}]}]}));};
 try{await assert.rejects(generateManuscript(options({storyId:'tanakh-ruth',age:'5-7',style:'Soft watercolor',mode:'ai'}),'offline-test-key'),/Scene 3.*invalid.*No illustrations/);assert.equal(calls,1);}finally{globalThis.fetch=prior;}
});
test('manual or resumed art cannot bill for a scene with a known invalid Ruth reference',async()=>{
 const previous=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw new Error('Provider must not be called');};
 try{await assert.rejects(generateIllustration({id:'37ff53b5-fa63-4c74-8a81-c1c8eeb7fd43',storyId:'tanakh-ruth'},{index:3,source:'Ruth 1:19,30'},'offline-test',Buffer.alloc(0),'print'),/Scene 3.*No image request/);assert.equal(calls,0);}finally{globalThis.fetch=previous;}
});

test('all supported catalogue IDs resolve through catalogue, saved-book and string aliases',()=>{
 const ids=['tanakh-ruth','christian-ruth','tanakh-creation','christian-creation','tanakh-david','christian-samaritan'];
 for(const id of ids){
  const entry=catalog.find(item=>item.id===id);assert.ok(entry,id);
  const packet=sourceGrounding(entry);assert.ok(packet,id);
  assert.equal(sourceGrounding({storyId:id,id:'book-uuid'}),packet);
  assert.equal(sourceGrounding(id),packet);
  assert.deepEqual(sourceReferenceIssues(entry,[{source:entry.reference}]),[],entry.reference);
  assert.equal(packet.checkedOn,'2026-11-18');assert.ok(packet.sources.every(url=>url.startsWith('https://')));
  assert.equal(Object.isFrozen(packet.facts),true);
 }
 assert.equal(sourceGrounding('tanakh-creation'),sourceGrounding('christian-creation'));
 for(const id of ['christian-david','tanakh-samaritan','tanakh-noah','constructor','__proto__','',null]){
  assert.equal(sourceGrounding(id),null,String(id));
  assert.equal(sourceCoverage(id).covered,false);
 }
 assert.equal(sourceGrounding({storyId:'unrecognized',id:'tanakh-ruth'}),null,'saved storyId is authoritative');
});

test('Creation validates ordered cross-chapter ranges inside Genesis 1:1–2:3',()=>{
 for(const id of ['tanakh-creation','christian-creation']){
  for(const source of ['Genesis 1','Genesis 1:1-2:3','Genesis 1:31-2:1,3','Genesis 1:1–5; 1:6–8','Genesis 2:1,2,3','genesis 1 : 31 — 2 : 3','Genesis 1; Genesis 2:1-3']){
   assert.deepEqual(sourceReferenceIssues(id,[{source}]),[],source);
  }
  for(const source of ['Genesis 0:1','Genesis 1:0','Genesis 1:32','Genesis 2:26','Genesis 3:1','Genesis 2:4','Genesis 1:30-2:4','Genesis 1-2','Genesis 2','Genesis 2:3-1:31','Genesis 1:8-6','Genesis 2:1,4','Ruth 1:1','Genesis 1:1; Ruth 1:2','Genesis 1:1;','Genesis']){
   assert.equal(sourceReferenceIssues(id,[{source}]).length,1,source);
  }
 }
});

test('David and Samaritan reject valid Bible verses outside their selected episodes',()=>{
 const cases=[
  {id:'tanakh-david',valid:['1 Samuel 16:1-13','1 Samuel 16:6-7,11-13','I Samuel 16:11','1Samuel 16:12-13','1 Samuel 16:1; 1 Samuel 16:13'],invalid:['1 Samuel 16','1 Samuel 15:35','1 Samuel 17:1','1 Samuel 16:14','1 Samuel 16:24','1 Samuel 16:0','1 Samuel 16:13-12','1 Samuel 16:13-17:1','2 Samuel 16:1','1 Samuel 16:1; Luke 10:30']},
  {id:'christian-samaritan',valid:['Luke 10:25-37','Luke 10:30-32,33-35','Luke 10:36; 10:37'],invalid:['Luke 10','Luke 9:1','Luke 11:1','Luke 10:24','Luke 10:38','Luke 10:43','Luke 10:0','Luke 10:37-36','Luke 10:37-9:1','Mark 10:25','Luke 10:30,38']}
 ];
 for(const {id,valid,invalid} of cases){
  for(const source of valid)assert.deepEqual(sourceReferenceIssues(id,[{source}]),[],source);
  for(const source of invalid)assert.equal(sourceReferenceIssues(id,[{source}]).length,1,source);
 }
});

test('Ruth chapter resets and continuations retain valid legacy cases and report actual scene indices',()=>{
 for(const source of ['Ruth 1:19;22','Ruth 1:22-2:3,4','Ruth 1:19; Ruth 2','Ruth 1;2;3;4','ruth 4:13-22'])assert.deepEqual(sourceReferenceIssues(story,[{source}]),[],source);
 for(const source of ['Ruth 1:19,','Ruth 1:19; Ruth 5','Ruth 1:19; Genesis 1','Ruth 4-1','Ruth 1:19-2:24','']){
  const [issue]=sourceReferenceIssues(story,[{index:8,source}]);assert.equal(issue.scene,8);assert.match(issue.message,/Scene 8.*invalid/);
 }
});

test('coverage and prompts distinguish structural support from narrative approval and preserve collection boundaries',()=>{
 const coverage=sourceCoverage('christian-samaritan');assert.equal(coverage.covered,true);assert.equal(coverage.reference,'Luke 10:25-37');assert.equal(coverage.certifiesNarrative,false);assert.deepEqual(coverage.supportingContext,[]);
 assert.match(coverage.validation,/bounds only/);assert.equal(sourceCoverage('tanakh-noah').certifiesNarrative,false);
 assert.deepEqual(sourceReferenceIssues('tanakh-noah',[{source:'unchecked'}]),[]);
 assert.match(sourceGroundingPrompt('tanakh-creation'),/no Christian overlays/);
 assert.match(sourceGroundingPrompt('christian-creation'),/labeled reflection/);
 assert.match(sourceGroundingPrompt('tanakh-david'),/not immediately crowned/);
 assert.match(sourceGroundingPrompt('tanakh-david'),/gives no numerical age/);
 assert.match(sourceGroundingPrompt('christian-samaritan'),/NEXT DAY/);
 assert.match(sourceGroundingPrompt('christian-samaritan'),/trusted adult/);
 for(const id of ['tanakh-ruth','tanakh-creation','tanakh-david','christian-samaritan']){
  const prompt=sourceGroundingPrompt(id);assert.match(prompt,/not a license or approval/);assert.match(prompt,/Numeric checks do not establish/);assert.match(prompt,/invented reassurance/);assert.match(prompt,/No additional supporting context/);
 }
 assert.equal(sourceGroundingPrompt('unknown'),'');
});

test('all newly covered stories block out-of-scope images without making a provider request',async()=>{
 const previous=globalThis.fetch;let calls=0;globalThis.fetch=async()=>{calls++;throw new Error('Provider must not be called');};
 try{
  for(const [storyId,source] of [['tanakh-creation','Genesis 2:4'],['christian-creation','Genesis 2:4'],['tanakh-david','1 Samuel 16:14'],['christian-samaritan','Luke 10:38']]){
   await assert.rejects(generateIllustration({id:'37ff53b5-fa63-4c74-8a81-c1c8eeb7fd43',storyId},{index:2,source},'offline-test',Buffer.alloc(0),'print'),/Scene 2.*No image request/);
  }
  assert.equal(calls,0);
 }finally{globalThis.fetch=previous;}
});
