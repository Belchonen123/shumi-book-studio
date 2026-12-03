import test from 'node:test';
import assert from 'node:assert/strict';
import {catalog} from './catalog.mjs';
import {additionalSourcePackets} from './source-packets.mjs';
import {sourceGrounding,sourceCoverage,sourceGroundingPrompt,sourceReferenceIssues} from './source-grounding.mjs';
import {generateIllustration,generateWritingPlan} from './openai.mjs';
import {options} from './core.mjs';

const boundaryCases=[
 ['tanakh-noah',['Genesis 6-9','Genesis 8:6-12','Genesis 9:29'],['Genesis 5:32','Genesis 6:23','Genesis 7:25','Genesis 8:23','Genesis 9:30','Genesis 10:1']],
 ['christian-noah',['Genesis 6:1-9:29'],['Genesis 10:1']],
 ['tanakh-abraham',['Genesis 18:1-15','Genesis 18:9-12'],['Genesis 18','Genesis 18:16','Genesis 21:1']],
 ['tanakh-moses',['Exodus 2:1-10','Exodus 2:4-6,7-10'],['Exodus 1:22','Exodus 2','Exodus 2:11']],
 ['tanakh-miriam',['Exodus 14-15:21','Exodus 14','Exodus 14:31-15:21','Exodus 15:20-21'],['Exodus 13:22','Exodus 14-15','Exodus 15','Exodus 15:22','Exodus 15-14:31']],
 ['tanakh-samuel',['1 Samuel 3:1-10','I Samuel 3:8-10'],['1 Samuel 3','1 Samuel 3:11']],
 ['christian-samuel',['1Samuel 3:1-10'],['1 Samuel 3:11']],
 ['tanakh-jonah',['Jonah 1-4','Jonah 1:16-2:1','Jonah 2:11','Jonah 3:10','Jonah 4:11'],['Jonah 1:17','Jonah 2:12','Jonah 3:11','Jonah 4:12','Jonah 5:1']],
 ['tanakh-daniel',['Daniel 6','Daniel 6:1-29','Daniel 6:24-29'],['Daniel 5:31','Daniel 6:30','Daniel 7:1']],
 ['tanakh-esther',['Esther 4-8','Esther 4:17-5:14','Esther 6:14-8:17'],['Esther 3:15','Esther 4:18','Esther 5:15','Esther 6:15','Esther 7:11','Esther 8:18','Esther 9:1']],
 ['tanakh-hannah',['1 Samuel 1-2:11','1 Samuel 1','1 Samuel 1:28-2:11'],['1 Samuel 1:29','1 Samuel 1-2','1 Samuel 2','1 Samuel 2:12','1 Samuel 2:19']],
 ['christian-nativity',['Luke 2:1-20','Luke 2:8-14,15-20'],['Luke 2','Luke 2:21','Matthew 2:1']],
 ['christian-sheep',['Luke 15:1-7','Luke 15:4-6'],['Luke 15','Luke 15:8']],
 ['christian-seed',['Mark 4:30-32','Mark 4:31-32'],['Mark 4','Mark 4:29','Mark 4:33']],
 ['christian-loaves',['John 6:1-14','John 6:8-13'],['John 6','John 6:15','Mark 6:35']],
 ['christian-storm',['Mark 4:35-41','Mark 4:38-41'],['Mark 4','Mark 4:34','Mark 4:42']],
 ['christian-children',['Mark 10:13-16','Mark 10:14-16'],['Mark 10','Mark 10:12','Mark 10:17']],
 ['christian-zacchaeus',['Luke 19:1-10','Luke 19:8-10'],['Luke 19','Luke 19:11','Luke 18:1']]
];

test('the complete 24-story catalogue has linked bounded packets, with no implied human approval',()=>{
 assert.equal(catalog.length,24);assert.equal(Object.keys(additionalSourcePackets).length,18);
 for(const story of catalog){
  const coverage=sourceCoverage(story),packet=sourceGrounding(story);
  assert.equal(coverage.covered,true,story.id);assert.equal(coverage.certifiesNarrative,false);
  assert.equal(coverage.humanEditorialApproval,false);assert.deepEqual(coverage.supportingContext,[]);
  assert.deepEqual(sourceReferenceIssues(story,[{source:story.reference}]),[],story.id);
  assert.ok(packet.sources.length);assert.ok(Object.isFrozen(packet));
  for(const source of packet.sources)assert.ok(['mechon-mamre.org','bible.usccb.org','www.biblegateway.com'].includes(new URL(source).hostname));
 }
 for(const [id,packet] of Object.entries(additionalSourcePackets)){
  assert.equal(packet.reviewStatus,'unreviewed',id);assert.equal(sourceCoverage(id).reviewStatus,'unreviewed');
  assert.equal(packet.provenance.kind,'ai-authored-source-summary');assert.equal(packet.provenance.humanEditorialApproval,false);
  assert.equal(packet.provenance.primaryTextInspectedOn,'2026-11-18');assert.ok(Object.isFrozen(packet.provenance));
  assert.throws(()=>{packet.facts.push('unapproved mutation');},TypeError);
  for(const fact of packet.facts){
   const citation=fact.match(/^([\d:-]+): /)?.[1];assert.ok(citation,`${id}: missing explicit range`);
   assert.deepEqual(sourceReferenceIssues(id,[{source:`${packet.book} ${citation}`}]),[],`${id}: ${citation}`);
  }
 }
});

for(const [id,valid,invalid] of boundaryCases)test(`${id} accepts selected verses and rejects chapter overflow or adjacent episodes`,()=>{
 for(const source of valid)assert.deepEqual(sourceReferenceIssues(id,[{source}]),[],source);
 for(const source of invalid){const issues=sourceReferenceIssues(id,[{index:28,source}]);assert.equal(issues.length,1,source);assert.equal(issues[0].scene,28);}
});

test('mixed chapter-to-verse ranges remain ordered and continuations stay at the final explicit chapter',()=>{
 for(const source of ['Exodus 14-15:20,21','Exodus 14 — 15 : 21','Exodus 14; Exodus 15:1-21'])assert.deepEqual(sourceReferenceIssues('tanakh-miriam',[{source}]),[],source);
 for(const source of ['Exodus 14-15:20,22','Exodus 14-15:0','Exodus 14-16:1','Exodus 15-14:31','Exodus 0-15:21','Exodus 14-15:21;'])assert.equal(sourceReferenceIssues('tanakh-miriam',[{source}]).length,1,source);
 assert.deepEqual(sourceReferenceIssues('tanakh-creation',[{source:'Genesis 1-2:3'}]),[]);
 assert.equal(sourceReferenceIssues('tanakh-creation',[{source:'Genesis 1-2:4'}]).length,1);
});

test('Hebrew numbering is explicit and shared episodes retain separate collection policies',()=>{
 assert.match(sourceCoverage('tanakh-jonah').versification,/Hebrew.*2:1.*1:17/);
 assert.match(sourceCoverage('tanakh-daniel').versification,/29 verses.*5:31/);
 for(const name of ['noah','samuel']){
  assert.equal(sourceGrounding(`tanakh-${name}`),sourceGrounding(`christian-${name}`));
  assert.match(sourceGroundingPrompt(`tanakh-${name}`),/no Christian overlays/);
  assert.match(sourceGroundingPrompt(`christian-${name}`),/labeled reflection/);
 }
 for(const [id] of boundaryCases){
  const prompt=sourceGroundingPrompt(id);assert.match(prompt,/unreviewed guidance/);assert.match(prompt,/No additional supporting context/);
  assert.match(prompt,/not a license or approval/);assert.match(prompt,/Numeric checks do not establish/);
 }
 assert.match(sourceGroundingPrompt('tanakh-moses'),/Exodus 1, outside/);
 assert.match(sourceGroundingPrompt('tanakh-jonah'),/does not narrate Jonah’s final answer/);
 assert.match(sourceGroundingPrompt('tanakh-esther'),/first decree is not simply erased/);
 assert.match(sourceGroundingPrompt('tanakh-hannah'),/not promise a baby/);
 assert.match(sourceGroundingPrompt('christian-seed'),/do not invent extra biblical events/);
 assert.match(sourceGroundingPrompt('christian-nativity'),/Magi and a guiding star do not appear/);
 assert.match(sourceGroundingPrompt('christian-zacchaeus'),/fourfold repayment/);
});

test('every newly covered story rejects a known invalid art source before any provider call',async()=>{
 const previous=globalThis.fetch;let calls=0;
 globalThis.fetch=async()=>{calls++;throw new Error('Unexpected provider call');};
 try{
  for(const [storyId,,invalid] of boundaryCases)await assert.rejects(generateIllustration({id:'37ff53b5-fa63-4c74-8a81-c1c8eeb7fd43',storyId},{index:28,source:invalid[0]},'offline-test',Buffer.alloc(0),'print'),/Scene 28.*No image request/);
  assert.equal(calls,0);
 }finally{globalThis.fetch=previous;}
});

test('a 28-scene connected plan uses source constraints and cannot invent adjacent source verses',async()=>{
 const previous=globalThis.fetch;let calls=0;
 globalThis.fetch=async(url,init)=>{
  calls++;const body=JSON.parse(init.body);assert.match(body.input,/unreviewed/);assert.match(body.input,/Mark 4:30-32/);
  assert.match(body.input,/do not invent extra biblical events/);
  const result={promise:'Wonder at small beginnings.',voice:'Simple and concrete.',emotionalArc:'From small seed to shelter.',endingPayoff:'Birds find shade.',sourceCautions:['Parable; no invented timetable.'],scenes:Array.from({length:28},(_,i)=>({index:i+1,source:i===27?'Mark 4:33':'Mark 4:30-32',event:'A small seed becomes a plant.',change:'Another part of the comparison comes into focus.',emotion:'Wonder.',pageTurn:'Look for the branches.',pictureRole:'Show a different detail of the plant.'}))};
  return new Response(JSON.stringify({status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify(result)}]}]}));
 };
 try{await assert.rejects(generateWritingPlan(options({storyId:'christian-seed',age:'5-7',style:'Soft watercolor',mode:'ai',sceneCount:28}),'offline-test'),/Scene 28.*invalid/);assert.equal(calls,1);}
 finally{globalThis.fetch=previous;}
});
