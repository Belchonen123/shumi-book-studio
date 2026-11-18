import {mountStoryReview,storyReviewFlagsHtml} from './story-review.js';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone=value=>JSON.parse(JSON.stringify(value));

export function localVoices(synth){
 return (synth?.getVoices?.()||[]).filter(voice=>voice.localService===true);
}

export function readingQueue(book,sceneIndex=null){
 const scenes=sceneIndex===null?book.scenes:[book.scenes[sceneIndex]].filter(Boolean);
 return scenes.flatMap((scene,offset)=>{
  const text=String(scene.text||'').trim();
  if(!text)return [];
  const chunks=[];
  let chunk='';
  for(const word of text.split(/\s+/)){
   if(chunk.length+word.length>600&&chunk){chunks.push(chunk);chunk='';}
   chunk+=(chunk?' ':'')+word;
  }
  if(chunk)chunks.push(chunk);
  return chunks.map(text=>({text,sceneIndex:sceneIndex===null?offset:sceneIndex}));
 });
}

/** Browser voices only: never allow the engine's implicit default voice. */
export function createLocalReader({synth,Utterance,onState=()=>{}}={}){
 let queue=[],generation=0,voiceId='',rate=1,position=-1,current=null;
 let state={status:'idle',sceneIndex:null,message:'Choose a scene or read all story scenes.'};
 const publish=next=>{state={...state,...next};onState({...state});};
 const voiceKey=voice=>voice.voiceURI+'|'+voice.lang+'|'+voice.name;
 const voices=()=>localVoices(synth);
 const selectedVoice=()=>voices().find(v=>voiceKey(v)===voiceId);
 function selectVoice(id){voiceId=id;}
 function stop(message='Reading stopped.'){
  generation++;queue=[];position=-1;current=null;
  synth?.cancel?.();
  publish({status:'idle',sceneIndex:null,message});
 }
 function next(token){
  if(token!==generation)return;
  if(++position>=queue.length){current=null;publish({status:'finished',message:'Read-aloud complete.'});return;}
  const voice=selectedVoice();
  if(!voice){stop('The selected local voice is no longer available. Choose another local voice.');return;}
  const item=queue[position],utterance=new Utterance(item.text);
  current=utterance;utterance.voice=voice;utterance.lang=voice.lang;utterance.rate=rate;
  utterance.onend=()=>{if(token===generation)next(token);};
  utterance.onerror=event=>{
   if(token!==generation)return;
   generation++;queue=[];current=null;
   publish({status:'error',message:'Read-aloud stopped'+(event.error?': '+event.error:'.')+' Try another local voice.'});
  };
  publish({status:'reading',sceneIndex:item.sceneIndex,message:'Reading scene '+(item.sceneIndex+1)+'.'});
  try{synth.speak(utterance);}catch(error){utterance.onerror({error:error.message});}
 }
 function start(book,sceneIndex=null){
  if(!synth||!Utterance){publish({status:'error',message:'Read-aloud is unavailable in this browser.'});return false;}
  const voice=selectedVoice();
  if(!voice){publish({status:'error',message:'No local voice is selected. Install or enable a device voice, then refresh voices.'});return false;}
  const nextQueue=readingQueue(book,sceneIndex);
  if(!nextQueue.length){publish({status:'error',message:'This selection has no story text to read.'});return false;}
  stop('Starting read-aloud…');queue=nextQueue;position=-1;next(generation);return true;
 }
 return {
  voices,voiceKey,selectVoice,start,stop,
  setRate(value){rate=[.8,1,1.2].includes(Number(value))?Number(value):1;},
  pause(){if(state.status==='reading'){synth.pause();publish({status:'paused',message:'Paused at scene '+(state.sceneIndex+1)+'.'});}},
  resume(){if(state.status==='paused'){if(!selectedVoice()){stop('The selected local voice is no longer available.');return;}synth.resume();publish({status:'reading',message:'Reading scene '+(state.sceneIndex+1)+'.'});}},
  getState:()=>({...state}),
  dispose(){generation++;queue=[];current=null;synth?.cancel?.();}
 };
}

const same=(a,b)=>JSON.stringify(a??null)===JSON.stringify(b??null);
const imageIdentity=image=>image?.file||image?.url||null;
export function compareBooks(current,previous){
 const fields=['title','parentNote','discussion','characterGuide','metadata','layout','age','style','reference','storyCraft','editorial','coverDesign'];
 const bookChanges=fields.filter(field=>!same(current[field],previous[field]));
 if(imageIdentity(current.characterSheet)!==imageIdentity(previous.characterSheet))bookChanges.push('characterSheet');
 const scenes=Array.from({length:Math.max(current.scenes.length,previous.scenes.length)},(_,index)=>{
  const now=current.scenes[index],before=previous.scenes[index],changes=[];
  if(!now||!before)changes.push(now?'Scene added':'Scene removed');
  if(!same(now?.text,before?.text))changes.push('Story text');
  if(!same(now?.art,before?.art))changes.push('Art brief');
  if(imageIdentity(now?.image)!==imageIdentity(before?.image))changes.push('Artwork');
  if(!same(now?.design,before?.design))changes.push('Page design');
  if(!same(now?.source,before?.source))changes.push('Source');
  return {index,current:now,previous:before,changes};
 });
 return {bookChanges,scenes,changedScenes:scenes.filter(scene=>scene.changes.length).length};
}

const words=text=>String(text||'').match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)||[];
export function writingInsights(book){
 const openings=new Map();
 const scenes=book.scenes.map((scene,index)=>{
  const tokens=words(scene.text),opening=tokens.slice(0,3).join(' ').toLowerCase();
  if(tokens.length>=3){if(!openings.has(opening))openings.set(opening,[]);openings.get(opening).push(index+1);}
  const sentences=String(scene.text||'').match(/[^.!?]+[.!?]*/g)||[];
  return {number:index+1,words:tokens.length,hasSource:Boolean(String(scene.source||'').trim()),longSentences:sentences.map(text=>({text:text.trim(),words:words(text).length})).filter(sentence=>sentence.words>25)};
 });
 const total=scenes.reduce((sum,scene)=>sum+scene.words,0),average=scenes.length?total/scenes.length:0;
 return {total,average,scenes,repeatedOpenings:[...openings].filter(([,sceneNumbers])=>sceneNumbers.length>1).map(([phrase,sceneNumbers])=>({phrase,scenes:sceneNumbers})),missingSources:scenes.filter(scene=>!scene.hasSource).map(scene=>scene.number)};
}

export function writingInsightsHtml(book){
 const insights=writingInsights(book),maximum=Math.max(1,...insights.scenes.map(scene=>scene.words));
 const long=insights.scenes.flatMap(scene=>scene.longSentences.map(sentence=>({...sentence,scene:scene.number}))),craft=book.storyCraft;
 return `<section class="panel writing-insights"><p class="eyebrow">EDITORIAL PROMPTS · NOT A QUALITY GRADE</p><h2>Shape the reading experience</h2><p class="fine">These mechanical checks help you choose what to read closely. Word counts do not measure storytelling quality, theological accuracy or age suitability.</p><div class="writing-metrics"><div><strong>${insights.total}</strong><span>story words</span></div><div><strong>${Math.round(insights.average)}</strong><span>words per scene · average</span></div><div><strong>${long.length}</strong><span>sentences over 25 words</span></div></div><details open><summary>Scene length and page-turn balance</summary><div class="scene-word-bars">${insights.scenes.map(scene=>`<div><span>Scene ${scene.number}</span><span class="word-bar"><i style="width:${scene.words/maximum*100}%"></i></span><b>${scene.words}</b></div>`).join('')}</div><p class="fine">Read short and long scenes in sequence. Check whether each page turn invites curiosity and gives the illustration room to tell part of the story.</p></details><div class="writing-prompts"><details><summary>Repeated three-word openings · ${insights.repeatedOpenings.length}</summary>${insights.repeatedOpenings.length?insights.repeatedOpenings.map(opening=>`<p>“${esc(opening.phrase)}” opens scenes ${opening.scenes.join(', ')}. Consider whether the repetition creates a useful refrain.</p>`).join(''):'<p>No identical three-word scene openings found.</p>'}</details><details><summary>Long sentences to read aloud · ${long.length}</summary>${long.length?long.map(sentence=>`<p><b>Scene ${sentence.scene} · ${sentence.words} words</b><br>${esc(sentence.text)}</p>`).join(''):'<p>No sentences over 25 words found. Listen for clarity at shorter lengths too.</p>'}</details><details><summary>Scene source references · ${insights.scenes.length-insights.missingSources.length}/${insights.scenes.length} present</summary><p>${insights.missingSources.length?'Missing source labels: scenes '+insights.missingSources.join(', ')+'.':'Every scene has a source label.'} Presence does not verify that the story accurately follows the source.</p></details></div>${craft?`<details class="story-craft"><summary>Saved story direction</summary>${[['storyPromise','Story promise'],['emotionalArc','Emotional arc'],['readAloudNotes','Read-aloud notes']].filter(([key])=>craft[key]).map(([key,label])=>`<p><b>${label}</b><br>${esc(typeof craft[key]==='string'?craft[key]:JSON.stringify(craft[key]))}</p>`).join('')}${Array.isArray(craft.scenePurposes)?`<ol>${craft.scenePurposes.map(purpose=>`<li>${esc(typeof purpose==='string'?purpose:JSON.stringify(purpose))}</li>`).join('')}</ol>`:''}</details>`:'<p class="fine">This edition has no saved story-direction notes.</p>'}</section>`;
}

/** Read-only comparison state never modifies the open draft. Requests may finish out of order. */
export function createRevisionReview({api,getBook,isDirty=()=>false,restore,onState=()=>{}}){
 let alive=true,request=0;
 let state={versions:[],selected:null,snapshot:null,loading:false,error:''};
 const publish=patch=>{if(alive){state={...state,...patch};onState({...state});}};
 async function select(revision){
  const token=++request,id=getBook().id;
  publish({selected:revision,snapshot:null,loading:true,error:''});
  try{
   const snapshot=await api('/api/books/'+encodeURIComponent(id)+'/versions/'+encodeURIComponent(revision));
   if(alive&&token===request)publish({snapshot,loading:false});
  }catch(error){if(alive&&token===request)publish({loading:false,error:error.message});}
 }
 async function load(){
  const token=++request,id=getBook().id;
  publish({loading:true,error:''});
  try{
   const versions=await api('/api/books/'+encodeURIComponent(id)+'/versions');
   if(!alive||token!==request)return;
   const selected=versions.find(v=>v.revision===state.selected)||versions.find(v=>!v.current)||versions[0];
   publish({versions,loading:false});
   if(selected)await select(selected.revision);
  }catch(error){if(alive&&token===request)publish({loading:false,error:error.message});}
 }
 async function restoreSelected(){
  if(!alive||state.loading||!state.snapshot||state.selected===getBook().revision)return false;
  const selected=state.selected;
  publish({loading:true,error:''});
  try{
   const restored=await restore(selected);
   if(alive){publish({loading:false});if(restored)await load();}
   return Boolean(restored);
  }catch(error){publish({loading:false,error:error.message});return false;}
 }
 return {load,select,restoreSelected,getState:()=>({...state}),comparison:()=>state.snapshot?compareBooks(getBook(),state.snapshot):null,isDirty,dispose(){alive=false;request++;}};
}

function thumbnail(scene,label,book,index,renderPage){
 if(!scene)return '<p class="fine">Scene absent in this version.</p>';
 if(renderPage){try{return '<div class="revision-page-thumbnail" aria-label="'+esc(label)+'">'+renderPage(book,index)+'</div>';}catch{}}
 return scene.image?.url?`<img class="revision-image" src="${esc(scene.image.url)}" alt="${esc(label)}" loading="lazy">`:'<div class="revision-no-image">No illustration</div>';
}

export function mountReviewWorkspace(container,{getBook,isDirty,getSceneIndex,api,restore,renderPage,onDraftChange=()=>{},hosted=false,synth=globalThis.speechSynthesis,Utterance=globalThis.SpeechSynthesisUtterance}){
 let alive=true,selectedScene=getSceneIndex(),compareScene=getSceneIndex();
 container.innerHTML=`<section class="panel read-aloud-panel"><p class="eyebrow">LISTEN TO THE STORY</p><h2>Read-aloud review</h2><p class="fine">Listen for rhythm, clarity and age suitability. Uses only voices this browser identifies as local; no AI narration request is made.</p><div class="read-aloud-selects"><label>Device voice<select data-review-voice aria-label="Local device voice"></select></label><label>Speed<select data-review-rate aria-label="Reading speed"><option value=".8">Gentle · 0.8×</option><option value="1" selected>Natural · 1×</option><option value="1.2">Brisk · 1.2×</option></select></label><label>Story scene<select data-review-scene aria-label="Read-aloud scene">${getBook().scenes.map((scene,i)=>`<option value="${i}" ${i===selectedScene?'selected':''}>Scene ${i+1}</option>`).join('')}</select></label></div><p class="fine" data-voice-availability></p><div class="review-actions"><button class="button primary" data-review-action="read-scene">Read selected scene</button><button class="button" data-review-action="read-book">Read all story scenes</button><button class="tool" data-review-action="pause" disabled>Pause</button><button class="tool" data-review-action="resume" disabled>Resume</button><button class="tool" data-review-action="stop" disabled>Stop</button><button class="tool" data-review-action="voices">Refresh voices</button></div><p class="read-aloud-status" role="status" data-reading-status>Choose a scene or read all story scenes.</p><p class="fine">Reads the current manuscript text, including unsaved edits. Changing scenes here does not change your page design. Leaving this tab stops playback.</p></section>${writingInsightsHtml(getBook())}<section class="panel revision-panel"><p class="eyebrow">PRESERVE YOUR EDITORIAL HISTORY</p><h2>Compare saved revisions</h2><div data-revision-content></div></section>`;
 const find=selector=>container.querySelector(selector);
 container.insertAdjacentHTML('afterbegin','<div data-story-board></div><div data-story-flags></div>');
 const refreshStoryFlags=()=>{if(alive)find('[data-story-flags]').innerHTML=storyReviewFlagsHtml(getBook());};
 const disposeStory=mountStoryReview(find('[data-story-board]'),{getBook,onDraftChange,getSceneIndex,onReviewChange:refreshStoryFlags});refreshStoryFlags();
 const reader=createLocalReader({synth,Utterance,onState(state){
  if(!alive)return;
  find('[data-reading-status]').textContent=state.message;
  find('[data-review-action=pause]').disabled=state.status!=='reading';
  find('[data-review-action=resume]').disabled=state.status!=='paused';
  find('[data-review-action=stop]').disabled=!['reading','paused'].includes(state.status);
  const running=['reading','paused'].includes(state.status);
  find('[data-review-voice]').disabled=running;find('[data-review-rate]').disabled=running;
  if(state.sceneIndex!==null){selectedScene=state.sceneIndex;find('[data-review-scene]').value=String(selectedScene);}
 }});
 function refreshVoices(){
  if(!alive)return;
  const select=find('[data-review-voice]'),before=select.value,voices=reader.voices();
  select.innerHTML=voices.length?voices.map(v=>`<option value="${esc(reader.voiceKey(v))}">${esc(v.name)} · ${esc(v.lang)}</option>`).join(''):'<option value="">No local voices available</option>';
  const selected=voices.find(v=>reader.voiceKey(v)===before)||voices.find(v=>/^en(?:-|$)/i.test(v.lang))||voices[0];
  select.value=selected?reader.voiceKey(selected):'';reader.selectVoice(select.value);
  const unavailable=!voices.length||!Utterance;
  find('[data-review-action=read-scene]').disabled=unavailable;find('[data-review-action=read-book]').disabled=unavailable;
  find('[data-voice-availability]').textContent=unavailable?'No local speech voice is available. Enable or install a device voice in your system settings, then refresh voices. Remote browser voices are not offered.':voices.length+' local voice'+(voices.length===1?'':'s')+' available. Voice quality and pronunciation depend on your device.';
 }
 let revision;
 function renderRevisions(){
  if(!alive)return;
  const host=find('[data-revision-content]');
  if(hosted){host.innerHTML='<p class="fine">Saved revision comparison and restore are available in the local studio. This shared-site edition does not expose those controls.</p>';return;}
  const state=revision.getState(),current=getBook(),diff=revision.comparison();
  const chosen=state.versions.find(v=>v.revision===state.selected);
  host.innerHTML=`<p class="fine">Compare without replacing your work. The current column includes ${isDirty()?'your unsaved changes':'the current saved draft'}. Restoring first saves your current work, then creates a new revision and resets publication review checks.</p><div class="revision-toolbar"><label>Saved revision<select data-revision-select ${state.loading?'disabled':''} aria-label="Saved revision">${state.versions.map(v=>`<option value="${v.revision}" ${v.revision===state.selected?'selected':''}>Revision ${v.revision}${v.current?' · current saved':''} · ${esc(v.action||'Saved')}</option>`).join('')}</select></label><button class="tool" data-review-action="reload-versions" ${state.loading?'disabled':''}>Refresh history</button></div>${chosen?`<p class="fine">${esc(chosen.title)} · ${esc(new Date(chosen.updatedAt).toLocaleString())} · ${chosen.illustratedScenes} illustrated scenes</p>`:''}${state.loading?'<p role="status">Loading revision…</p>':''}${state.error?`<p class="status-note" role="alert">${esc(state.error)}</p>`:''}${diff?`<div class="revision-summary"><strong>${diff.changedScenes} of ${diff.scenes.length} scenes differ</strong><span>${diff.bookChanges.length?'Book-level changes: '+esc(diff.bookChanges.join(', ')):'Book details and character reference unchanged.'}</span></div><label class="revision-scene-select">Compare scene<select data-compare-scene aria-label="Compare scene">${diff.scenes.map(s=>`<option value="${s.index}" ${s.index===compareScene?'selected':''}>Scene ${s.index+1}${s.changes.length?' · '+s.changes.join(', '):' · unchanged'}</option>`).join('')}</select></label><div data-scene-comparison></div><details class="revision-book-details"><summary>Book details and character reference</summary><div class="revision-columns">${[current,state.snapshot].map((book,i)=>`<div><h3>${i?'Saved revision '+state.selected:'Current draft'}</h3>${book.characterSheet?.url?`<img class="revision-reference" src="${esc(book.characterSheet.url)}" alt="${i?'Saved':'Current'} character reference" loading="lazy">`:'<p class="fine">No character reference.</p>'}<p><b>Title</b><br>${esc(book.title)}</p><p><b>Character guide</b><br>${esc(book.characterGuide)}</p><p><b>Description</b><br>${esc(book.metadata?.description)}</p><p><b>Keywords</b><br>${esc(book.metadata?.keywords?.join(' · '))}</p></div>`).join('')}</div></details><div class="revision-restore"><button class="button" data-review-action="restore-version" ${state.loading||state.selected===current.revision?'disabled':''}>${isDirty()?'Save current work & restore':'Restore'} revision ${state.selected} as a new revision</button><p class="fine">The current saved revision and its artwork remain in history. Review the restored book again before export.</p></div>`:!state.loading&&!state.error?'<p class="fine">No saved revisions are available yet.</p>':''}`;
  if(diff)renderComparison();
 }
 function renderComparison(){
  const state=revision.getState(),diff=revision.comparison();if(!diff)return;
  compareScene=Math.max(0,Math.min(compareScene,diff.scenes.length-1));
  const scene=diff.scenes[compareScene];
  find('[data-scene-comparison]').innerHTML=`<p class="revision-change-tags">${scene.changes.length?scene.changes.map(change=>`<span>${esc(change)}</span>`).join(''):'This scene is unchanged.'}</p><div class="revision-columns">${[scene.current,scene.previous].map((s,i)=>`<article><h3>${i?'Saved revision '+state.selected:'Current draft'+(isDirty()?' · unsaved':'')}</h3>${thumbnail(s,(i?'Saved':'Current')+' scene '+(compareScene+1),i?state.snapshot:getBook(),compareScene,renderPage)}<h4>Story text</h4><p class="revision-copy">${esc(s?.text||'No story text.')}</p><h4>Illustration brief</h4><p class="revision-copy">${esc(s?.art||'No illustration brief.')}</p><p class="fine">${esc(s?.source||'')}</p></article>`).join('')}</div>`;
 }
 revision=createRevisionReview({api,getBook,isDirty,restore,onState:renderRevisions});
 const click=async event=>{
  const button=event.target.closest('[data-review-action]');if(!button)return;
  event.stopPropagation();
  switch(button.dataset.reviewAction){
   case 'read-scene':reader.start(clone(getBook()),selectedScene);break;
   case 'read-book':reader.start(clone(getBook()));break;
   case 'pause':reader.pause();break;
   case 'resume':reader.resume();break;
   case 'stop':reader.stop();break;
   case 'voices':refreshVoices();break;
   case 'reload-versions':await revision.load();break;
   case 'restore-version':reader.stop();await revision.restoreSelected();break;
  }
 };
 const change=event=>{
  event.stopPropagation();const el=event.target;
  if(el.hasAttribute('data-review-voice'))reader.selectVoice(el.value);
  if(el.hasAttribute('data-review-rate'))reader.setRate(el.value);
  if(el.hasAttribute('data-review-scene'))selectedScene=Number(el.value);
  if(el.hasAttribute('data-revision-select'))void revision.select(Number(el.value));
  if(el.hasAttribute('data-compare-scene')){compareScene=Number(el.value);renderComparison();}
 };
 container.addEventListener('click',click);container.addEventListener('change',change);
 synth?.addEventListener?.('voiceschanged',refreshVoices);
 refreshVoices();renderRevisions();if(!hosted)void revision.load();
 return()=>{alive=false;disposeStory();reader.dispose();revision.dispose();synth?.removeEventListener?.('voiceschanged',refreshVoices);container.removeEventListener('click',click);container.removeEventListener('change',change);};
}
