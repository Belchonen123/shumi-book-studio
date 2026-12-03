import {writingMetrics} from './writing-metrics.js';

export const WRITING_CHECK_VERSION='1.0.0';
const words=value=>String(value||'').match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)||[];
const normalized=value=>words(value).map(word=>word.toLowerCase()).join(' ');
const text=value=>typeof value==='string'?value.trim():'';
const byScene=(rows,index)=>Array.isArray(rows)?rows.find(row=>row?.index===index):null;
const groups=rows=>{const map=new Map();for(const {key,index}of rows){if(!key)continue;if(!map.has(key))map.set(key,[]);map.get(key).push(index);}return [...map].map(([key,scenes])=>({key,scenes}));};

/** Deterministic editorial observations. Planning coverage means notes exist;
 * it cannot establish that the prose is good, source-accurate or causally sound. */
export function writingQuality(book){
 const scenes=Array.isArray(book?.scenes)?book.scenes:[],metrics=writingMetrics({...book,scenes}),findings=[];
 const add=(rule,category,priority,indices,title,evidence,action)=>findings.push({id:rule+':'+indices.join('-'),rule,category,priority,scenes:indices,title,evidence,action});
 for(const flag of metrics.flags){
  const rules={
   'identical-scenes':['prose','attention','Repeated whole scenes','Give the later scene its own source-supported action or change; keep a refrain only as part of otherwise distinct prose.'],
   'similar-scenes':['prose','review','Very similar scene wording','Compare the two whole scenes. Retain an intentional refrain, then change the supported action, consequence or viewpoint that gives this page a purpose.'],
   length:['pacing','review','Outside the drafting word target','Read this scene in its page context. Tighten or expand only where clarity and the actual caption frame need it; do not add facts to meet a word count.'],
   'breath-length':['pacing','review','Long sentence to read aloud','Read the sentence aloud. Try a natural pause or a shorter sentence if the meaning and speaker remain clear.']
  },rule=rules[flag.kind];if(rule)add(flag.kind,...rule.slice(0,2),flag.scenes,rule[2],flag.evidence,rule[3]);
 }
 const openings=groups(scenes.map((scene,i)=>({index:scene.index||i+1,key:words(scene.text).length>=6?normalized(words(scene.text).slice(0,3).join(' ')):''}))).filter(group=>group.scenes.length>=3);
 for(const group of openings)add('repeated-opening','prose','review',group.scenes,'Several scenes begin the same way',`The first three words repeat: “${group.key}”.`,'Listen to these openings in sequence. Vary one if the cadence feels automatic; preserve deliberate repeated phrasing.');
 for(const group of metrics.repeatedSentences)add('shared-sentence','prose','note',group.scenes,'Shared sentence or refrain',`The same sentence appears in more than one scene: “${group.text}”.`,'Check whether this is an intentional refrain. A recurring sentence alone is not evidence of a duplicate scene.');
 const evidence=scenes.map((scene,i)=>{
  const index=scene.index||i+1,plan=byScene(book?.writingPipeline?.plan?.scenes,index),editorial=byScene(book?.editorial?.scenes,index),craft=Array.isArray(book?.storyCraft?.scenePurposes)?book.storyCraft.scenePurposes[i]:'';
  const change=text(editorial?.purpose)||text(plan?.change)||text(craft),pageTurn=text(editorial?.pageTurn)||text(plan?.pageTurn),pictureRole=text(editorial?.visualFocus)||text(plan?.pictureRole),source=text(scene.source),art=text(scene.art);
  if(!text(scene.text))add('missing-prose','prose','attention',[index],'Scene text is empty','No manuscript wording is recorded for this scene.','Write or explicitly request prose for the scene before illustration or print review.');
  if(/^(?:outline\s*:|test scene\b|offline(?:\s+test|\s+fixture)?\b|todo\b|tbd\b)/i.test(text(scene.text)))add('placeholder-prose','prose','attention',[index],'Possible outline or test wording','The scene starts with an outline, test or placeholder marker.','Replace fixture or planning wording with the intended story text; inspect the full sentence before removing a marker.');
  if(!source)add('missing-source-label','planning','review',[index],'Source label is missing','This scene has no recorded source label.','Record the supporting passage and have a qualified editor check it; a label alone never verifies the story.');
  if(!art)add('missing-art-brief','planning','review',[index],'Picture direction is missing','No illustration brief is recorded for this scene.','Name the source-supported focal action and what the image adds beyond the wording.');
  const missing=[!change?'scene change':null,!pageTurn?'page-turn intention':null,!pictureRole?'picture role':null].filter(Boolean);
  if(missing.length)add('missing-progression-notes','planning','note',[index],'Story-development notes are incomplete',`No saved ${missing.join(', ')}.`,'Record the purpose already present in the story. Missing notes do not prove that the manuscript lacks progression; review the prose alongside its neighbors.');
  return {index,text:text(scene.text),source,art,change,pageTurn,pictureRole,event:text(plan?.event),origin:text(editorial?.purpose)?'publisher notes':text(plan?.change)?'saved AI plan':text(craft)?'draft craft notes':'not recorded'};
 });
 for(const group of groups(evidence.map(row=>({index:row.index,key:words(row.change).length>=4?normalized(row.change):''}))).filter(group=>group.scenes.length>1))add('repeated-progression-note','planning','review',group.scenes,'The same scene-change note is reused',`The saved change note repeats: “${group.key}”.`,'Describe each scene’s specific supported action and consequence. This finding concerns the notes, not a conclusion that the prose is identical.');
 const rank={attention:0,review:1,note:2};findings.sort((a,b)=>rank[a.priority]-rank[b.priority]||a.scenes[0]-b.scenes[0]||a.rule.localeCompare(b.rule));
 const coverage={scenes:scenes.length,changeNotes:evidence.filter(row=>row.change).length,pageTurnNotes:evidence.filter(row=>row.pageTurn).length,pictureRoles:evidence.filter(row=>row.pictureRole).length,sourceLabels:evidence.filter(row=>row.source).length,artBriefs:evidence.filter(row=>row.art).length};
 return {version:WRITING_CHECK_VERSION,metrics,coverage,findings,evidence,summary:{attention:findings.filter(row=>row.priority==='attention').length,review:findings.filter(row=>row.priority==='review').length,notes:findings.filter(row=>row.priority==='note').length},notice:'Local mechanical checks and saved-note coverage, not a literary score, reading-age assessment, source verification or publication approval. No prose is changed.'};
}

export function qualitySnapshotMatches(book,snapshot){
 if(!Array.isArray(snapshot?.inputScenes)||!Array.isArray(book?.scenes))return null;
 if(snapshot.inputScenes.some(row=>!row||typeof row!=='object'))return null;
 const selected=rows=>rows.map(({index,text,art,source})=>({index,text,art,source}));
 return JSON.stringify(selected(snapshot.inputScenes))===JSON.stringify(selected(book.scenes));
}

/** The manuscript is already saved beside this report; do not duplicate it in
 * every artifact or prompt. Bound findings explicitly and disclose omissions. */
export function writingQualitySnapshot(book){
 const report=writingQuality(book),limit=100;
 return {version:report.version,coverage:report.coverage,summary:report.summary,findings:report.findings.slice(0,limit),totalFindings:report.findings.length,omittedFindings:Math.max(0,report.findings.length-limit),notice:report.notice};
}
