import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {writingQuality,writingQualitySnapshot,qualitySnapshotMatches} from '../public/writing-quality.js';
import {renderWritingPipeline,renderWritingQuality,mountWritingPipeline} from '../public/writing-pipeline-ui.js';
import {writingPolicyDefinition,writingPolicyPrompt,recordPromptPolicy,normalizePromptPolicy} from '../public/prompt-registry.js';
import {writingQualityBenchmarks,qualityBenchmarkBook} from './fixtures/writing-quality-benchmarks.mjs';

for(const fixture of writingQualityBenchmarks)test('editorial benchmark: '+fixture.id,()=>{
 const book=fixture.make(),before=structuredClone(book),report=writingQuality(book),rules=new Set(report.findings.map(row=>row.rule));
 for(const rule of fixture.must)assert.ok(rules.has(rule),`Expected ${rule}`);
 for(const rule of fixture.mustNot)assert.ok(!rules.has(rule),`Unexpected ${rule}`);
 assert.deepEqual(book,before);assert.deepEqual(writingQuality(book),report,'Check results are deterministic');assert.equal(report.coverage.scenes,8);assert.equal(report.score,undefined);assert.equal(report.rating,undefined);
 assert.ok(report.findings.every(row=>row.scenes.length&&row.evidence&&row.action&&['attention','review','note'].includes(row.priority)));
});

test('coverage records note presence and keeps missing notes distinct from prose findings',()=>{
 const book=qualityBenchmarkBook();delete book.writingPipeline;const report=writingQuality(book);assert.equal(report.coverage.changeNotes,0);assert.equal(report.coverage.sourceLabels,8);assert.equal(report.findings.filter(row=>row.rule==='missing-progression-notes').length,8);assert.ok(report.findings.filter(row=>row.rule==='missing-progression-notes').every(row=>row.priority==='note'&&row.action.includes('do not prove')));assert.equal(report.findings.filter(row=>row.rule==='identical-scenes').length,0);
 book.storyCraft={scenePurposes:Array.from({length:8},(_,i)=>`Specific supported action ${i+1}.`)};assert.equal(writingQuality(book).coverage.changeNotes,8);
 book.referenceStyle={id:'playground-picturebook',version:1,variant:'alternating'};assert.deepEqual(writingQuality(book).metrics.scenes[2].target,{min:10,max:16});
});

test('saved critique evidence is distinct from current edits and malformed optional history stays readable',()=>{
 const book=qualityBenchmarkBook(),snapshot={inputScenes:structuredClone(book.scenes),quality:writingQualitySnapshot(book)};assert.equal(qualitySnapshotMatches(book,snapshot),true);book.scenes[7].text='Naomi held Obed while the family gathered nearby.';assert.equal(qualitySnapshotMatches(book,snapshot),false);assert.equal(snapshot.inputScenes[7].text,qualityBenchmarkBook().scenes[7].text);assert.equal(qualitySnapshotMatches(book,{inputScenes:[null]}),null);
 book.writingPipeline={mode:'polished',plan:{}};const html=renderWritingPipeline(book);assert.match(html,/record is incomplete/);assert.match(html,/What deserves a closer read/);assert.match(html,/Historical request provenance is unavailable/);assert.ok(!html.includes('Policy 2.0.0<br>'));
});

test('prompt provenance fingerprints exact inputs and accepts only bounded historical metadata',async()=>{
 const definition=writingPolicyDefinition(),prompt='Fixture brief\n'+writingPolicyPrompt('draft'),a=await recordPromptPolicy('draft',prompt),b=await recordPromptPolicy('draft',prompt+' changed');assert.equal(a.policyVersion,definition.version);assert.equal(a.promptSha256,createHash('sha256').update(prompt).digest('hex'));assert.notEqual(a.promptSha256,b.promptSha256);assert.deepEqual(normalizePromptPolicy({...a,untrusted:'ignored'}),a);assert.equal(normalizePromptPolicy({...a,promptSha256:'<script>'}),null);assert.equal(normalizePromptPolicy({...a,policyVersion:'x'.repeat(1000)}),null);assert.equal(normalizePromptPolicy(null),null);assert.throws(()=>writingPolicyPrompt('arbitrary'),/known/);
 definition.principles[0]='Changed copy';assert.notEqual(writingPolicyDefinition().principles[0],'Changed copy');
});

test('quality filters escape manuscript evidence and never mutate or request generation',()=>{
 const book=qualityBenchmarkBook();book.scenes[0].text='<img src=x onerror=alert(1)>';delete book.writingPipeline;const original=structuredClone(book),html=renderWritingQuality(book,'planning');assert.ok(!html.includes('<img'));assert.match(html,/&lt;img/);assert.match(html,/Scene progression/);assert.ok(!html.includes('Outside the drafting word target'));assert.ok(!html.includes('data-ai-'));assert.deepEqual(book,original);
 const handlers=new Map(),section={outerHTML:''},container={innerHTML:'',addEventListener:(kind,fn)=>handlers.set(kind,fn),removeEventListener:(kind)=>handlers.delete(kind),replaceChildren(){this.innerHTML='';},querySelector:()=>section};const mounted=mountWritingPipeline(container,{getBook:()=>book});handlers.get('change')({target:{value:'planning',matches:()=>true}});assert.match(section.outerHTML,/option value="planning" selected/);assert.deepEqual(book,original);mounted.destroy();assert.equal(handlers.size,0);
});

test('bounded persisted check summaries disclose omitted findings and retain full live evidence',()=>{
 const book=qualityBenchmarkBook();book.scenes=Array.from({length:32},(_,i)=>({index:i+1,text:`Ruth carefully gathered the fallen grain behind the workers in the field and carried bundle number ${i} home to Naomi.`,art:'A field.',source:'Ruth 2'}));delete book.writingPipeline;const live=writingQuality(book),snapshot=writingQualitySnapshot(book);assert.ok(live.findings.length>100);assert.equal(snapshot.findings.length,100);assert.equal(snapshot.totalFindings,live.findings.length);assert.equal(snapshot.omittedFindings,live.findings.length-100);assert.equal(live.evidence.length,32);assert.equal(snapshot.evidence,undefined);
});
