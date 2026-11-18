import {referenceStyleWritingTargets} from './reference-styles.js';
const tokens=value=>String(value||'').match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)||[];
const normalized=value=>tokens(value).map(word=>word.toLowerCase()).join(' ');

/** Observable text measurements only. These are not literary, age or theology scores. */
export function writingMetrics(book){
 let captionTargets=[];try{captionTargets=referenceStyleWritingTargets(book);}catch{}
 const target=captionTargets.length?{min:Math.min(...captionTargets.map(row=>row.min)),max:Math.max(...captionTargets.map(row=>row.max))}:book.age==='3-5'?{min:20,max:30}:{min:35,max:50};
 const scenes=(book.scenes||[]).map((scene,i)=>{
  const words=tokens(scene.text),sentences=String(scene.text||'').split(/[.!?]+(?:[”"']|\s|$)/u).map(text=>tokens(text).length).filter(Boolean);
  const selectedTarget=captionTargets.find(row=>row.index===(scene.index||i+1));return {index:scene.index||i+1,words:words.length,sentences:sentences.length,longestSentenceWords:Math.max(0,...sentences),meanSentenceWords:sentences.length?Math.round(words.length/sentences.length*10)/10:0,target:selectedTarget?{min:selectedTarget.min,max:selectedTarget.max}:{...target}};
 });
 const exact=new Map(),pairs=[],repeatedSentences=new Map();
 for(const [i,scene] of (book.scenes||[]).entries()){
  const key=normalized(scene.text),index=scene.index||i+1,words=tokens(scene.text).map(x=>x.toLowerCase());
  if(words.length>=6){if(!exact.has(key))exact.set(key,[]);exact.get(key).push(index);}
  pairs.push({index,words:words.length,key,pairs:new Set(words.slice(1).map((w,j)=>words[j]+' '+w))});
  for(const sentence of String(scene.text||'').split(/[.!?]+(?:[”"']|\s|$)/u)){const k=normalized(sentence);if(tokens(sentence).length<6)continue;if(!repeatedSentences.has(k))repeatedSentences.set(k,new Set());repeatedSentences.get(k).add(index);}
 }
 const exactDuplicates=[...exact].filter(([,indices])=>indices.length>1).map(([text,indices])=>({scenes:indices,words:tokens(text).length})),nearDuplicates=[];
 for(let i=0;i<pairs.length;i++)for(let j=i+1;j<pairs.length;j++){
  const a=pairs[i],b=pairs[j];if(a.key===b.key||Math.min(a.words,b.words)<8||Math.min(a.words,b.words)/Math.max(a.words,b.words)<.75)continue;
  const overlap=2*[...a.pairs].filter(x=>b.pairs.has(x)).length/(a.pairs.size+b.pairs.size);
  if(overlap>=.88)nearDuplicates.push({scenes:[a.index,b.index],sharedBigramRatio:Math.round(overlap*100)/100});
 }
 const flags=[];
 for(const row of scenes){const bounds=row.target;if(row.words<bounds.min||row.words>bounds.max)flags.push({kind:'length',scenes:[row.index],evidence:`${row.words} words; chosen drafting target is ${bounds.min}–${bounds.max}. This may be intentional.`});if(row.longestSentenceWords>(book.age==='3-5'?16:23))flags.push({kind:'breath-length',scenes:[row.index],evidence:`Longest sentence has ${row.longestSentenceWords} words. Read aloud to judge the pause and clarity.`});}
 for(const group of exactDuplicates)flags.push({kind:'identical-scenes',scenes:group.scenes,evidence:'Complete scene wording is identical after punctuation and capitalization are ignored.'});
 for(const group of nearDuplicates)flags.push({kind:'similar-scenes',scenes:group.scenes,evidence:'At least 88% of distinct adjacent word pairs match in similarly sized scenes.'});
 const wordCount=scenes.reduce((sum,row)=>sum+row.words,0);
 return {version:1,wordCount,sceneCount:scenes.length,target,scenes,exactDuplicates,nearDuplicates,repeatedSentences:[...repeatedSentences].filter(([,indices])=>indices.size>1).map(([text,indices])=>({text,scenes:[...indices]})),flags,notice:'Mechanical text measurements and drafting targets; human review is still needed for reading age, literary quality and source accuracy.'};
}
