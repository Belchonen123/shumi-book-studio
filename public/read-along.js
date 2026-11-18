import {physicalPages} from './page-model.js';

export function buildReadAlongModel(book){
 const pages=physicalPages(book),screens=[];
 const textFor=page=>{
  const layers=page.scene?page.scene.design.layers.filter(layer=>layer.side===page.side):page.layers||[];
  return layers.filter(layer=>layer.kind==='text'&&!layer.hidden&&layer.opacity>0).slice().sort((a,b)=>a.y-b.y||a.x-b.x).map(layer=>layer.text).filter(Boolean).join('\n\n');
 };
 for(let first=0;first<pages.length;){
  const batch=first===0?[pages[first++]]:pages.slice(first,first+=2);
  const numbers=batch.map(page=>page.number);
  screens.push({width:batch.reduce((total,page)=>total+page.width,0),height:Math.max(...batch.map(page=>page.height)),label:numbers.length===1?'Page '+numbers[0]:'Pages '+numbers.join('–'),pageNumbers:numbers,sceneNumbers:[...new Set(batch.filter(page=>page.scene).map(page=>page.sceneIndex+1))],pages:batch,text:batch.map(textFor).filter(Boolean).join('\n\n')});
 }
 return {title:book.title,screens};
}

/** Self-contained so the downloaded edition uses exactly the same local-only player. */
export function createReadAlongController({model,synth,Utterance,onState=()=>{}}){
 let generation=0,queue=[],position=-1,voiceId='',rate=1,utterance=null;
 let state={status:'idle',screenIndex:0,wordStart:null,wordEnd:null,boundaries:null,message:'Choose a local voice, then press Play.'};
 const voiceKey=voice=>voice.voiceURI+'|'+voice.lang+'|'+voice.name;
 const voices=()=>synth?.getVoices?.().filter(voice=>voice.localService===true)||[];
 const chosen=()=>voices().find(voice=>voiceKey(voice)===voiceId);
 const publish=patch=>{state={...state,...patch};onState({...state});};
 const clear=()=>{generation++;queue=[];position=-1;utterance=null;synth?.cancel?.();};
 function stop(){clear();publish({status:'idle',wordStart:null,wordEnd:null,message:'Playback stopped.'});}
 function next(token){
  if(token!==generation)return;
  if(++position>=queue.length){utterance=null;publish({status:'finished',wordStart:null,wordEnd:null,message:'Read-along complete.'});return;}
  const item=queue[position],voice=chosen();
  if(!voice){clear();publish({status:'error',wordStart:null,wordEnd:null,message:'That local voice is unavailable. Choose another local voice.'});return;}
  utterance=new Utterance(item.text);utterance.voice=voice;utterance.lang=voice.lang;utterance.rate=rate;
  let hadWordBoundary=false;
  utterance.onboundary=event=>{
   if(token!==generation||event.name&&event.name!=='word'||!Number.isInteger(event.charIndex)||event.charIndex<0||event.charIndex>=item.text.length)return;
   const offset=item.start+event.charIndex,source=model.screens[item.screenIndex].text;
   const words=[...source.matchAll(/\S+/g)],word=words.find(word=>word.index<=offset&&word.index+word[0].length>offset)||words.find(word=>word.index>offset);
   if(!word)return;hadWordBoundary=true;publish({boundaries:true,wordStart:word.index,wordEnd:word.index+word[0].length});
  };
  utterance.onend=()=>{if(token!==generation)return;if(!hadWordBoundary&&state.boundaries!==true)publish({boundaries:false});next(token);};
  utterance.onerror=event=>{if(token!==generation)return;clear();publish({status:'error',wordStart:null,wordEnd:null,message:'Playback stopped'+(event.error?': '+event.error:'.')+' Try another local voice.'});};
  publish({status:'playing',screenIndex:item.screenIndex,wordStart:null,wordEnd:null,message:'Reading '+model.screens[item.screenIndex].label.toLowerCase()+'.'});
  try{synth.speak(utterance);}catch(error){utterance.onerror({error:error.message});}
 }
 function play(screenIndex=0){
  if(!synth||!Utterance||!chosen()){publish({status:'error',message:'No local device voice is available. Enable a device voice, then refresh voices.'});return false;}
  clear();const startIndex=Math.max(0,Math.min(model.screens.length-1,Math.floor(Number(screenIndex)||0)));
  for(let index=startIndex;index<model.screens.length;index++){
   const text=model.screens[index].text;let start=0;
   while(start<text.length){while(/\s/.test(text[start]||'')&&start<text.length)start++;if(start>=text.length)break;let end=Math.min(start+600,text.length);if(end<text.length){const space=Math.max(text.lastIndexOf(' ',end),text.lastIndexOf('\n',end));if(space>start)end=space;}queue.push({screenIndex:index,start,text:text.slice(start,end)});start=end;}
  }
  if(!queue.length){publish({status:'idle',wordStart:null,wordEnd:null,message:'There is no visible text to read from this page onward.'});return false;}
  publish({boundaries:null});next(generation);return true;
 }
 return {voices,voiceKey,play,stop,getState:()=>({...state}),selectVoice(value){voiceId=value;},setRate(value){rate=[.8,1,1.2].includes(Number(value))?Number(value):1;},pause(){if(state.status==='playing'){synth.pause();publish({status:'paused',message:'Playback paused.'});}},resume(){if(state.status==='paused'){if(!chosen()){stop();return;}synth.resume();publish({status:'playing',message:'Reading '+model.screens[state.screenIndex].label.toLowerCase()+'.'});}},dispose(){clear();}};
}

export const readAlongStyles=`.readalong-workspace{max-width:1220px;margin:auto;padding:24px}.readalong-heading{display:flex;justify-content:space-between;gap:20px;align-items:center}.readalong-heading h2{font:30px 'Source Serif 4',Georgia,serif;margin:0 0 8px}.readalong-heading p{font:12px/1.6 'Source Sans 3',Arial,sans-serif;color:#64785a}.readalong-toolbar{display:flex;flex-wrap:wrap;align-items:end;gap:9px;margin:22px 0 14px}.readalong-toolbar label{font:11px 'Source Sans 3',Arial,sans-serif;color:#607652}.readalong-toolbar select{display:block;max-width:300px;margin-top:5px;padding:8px;border:1px solid #c9d6bc;border-radius:5px;background:#fffdf7}.readalong-workspace button{cursor:pointer;padding:9px 13px;border:1px solid #c5d3b7;border-radius:6px;background:#f9fbf4;color:#34552c;font:12px 'Source Sans 3',Arial,sans-serif}.readalong-workspace button:disabled{opacity:.45;cursor:default}.readalong-workspace [data-readalong=play]{background:#315541;color:white;border-color:#315541}.readalong-status{min-height:20px;font:12px 'Source Sans 3',Arial,sans-serif;color:#4d6940}.readalong-stage{padding:20px;background:#d5deca;border-radius:9px}.readalong-viewport{position:relative;width:100%;overflow:hidden;outline:none}.readalong-spread{display:flex;position:absolute;left:50%;top:0;transform-origin:top center;gap:0;filter:drop-shadow(0 5px 10px #2c462c22)}.readalong-transcript{position:relative;max-height:220px;overflow:auto;margin-top:18px;padding:20px 24px;background:#fffdf7;border:1px solid #d5decb;border-radius:8px;font:21px/1.7 'Source Serif 4',Georgia,serif;white-space:pre-wrap;color:#294d38}.readalong-word.is-current{background:#f3d777;color:#233c2b;border-radius:3px;box-shadow:0 0 0 2px #f3d777}.readalong-note{font:11px/1.6 'Source Sans 3',Arial,sans-serif;color:#74856b}.readalong-page-controls{display:flex;justify-content:center;align-items:center;gap:12px;margin-top:16px}.readalong-page-controls select{max-width:240px;padding:8px;border:1px solid #c9d6bc;border-radius:5px}.readalong-workspace button:focus-visible,.readalong-viewport:focus-visible{outline:3px solid #7196c4;outline-offset:2px}@media(max-width:700px){.readalong-workspace{padding:14px}.readalong-heading{display:block}.readalong-stage{padding:9px}.readalong-transcript{font-size:18px;padding:14px}.readalong-toolbar select{max-width:230px}.readalong-page-controls{gap:5px}}`;

/** Also embedded in the downloaded edition. Keep this function free of module-only dependencies. */
export function mountReadAlongView(container,{model,renderSpread,onExport,synth=globalThis.speechSynthesis,Utterance=globalThis.SpeechSynthesisUtterance,initialScreen=0}){
 const escape=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
 let alive=true,index=Math.max(0,Math.min(model.screens.length-1,initialScreen)),activeWord=null;
 container.innerHTML=`<section class="readalong-workspace"><div class="readalong-heading"><div><h2>${escape(model.title)}</h2><p>Read together, then listen with a local device voice.</p></div>${onExport?'<button type="button" data-readalong="export">Download read-along HTML</button>':''}</div><div class="readalong-toolbar"><label>Local device voice<select data-readalong-voice aria-label="Read-along local voice"></select></label><label>Speed<select data-readalong-rate aria-label="Read-along speed"><option value=".8">Gentle · 0.8×</option><option value="1" selected>Natural · 1×</option><option value="1.2">Brisk · 1.2×</option></select></label><button type="button" data-readalong="play">▶ Play from here</button><button type="button" data-readalong="pause" disabled>Pause</button><button type="button" data-readalong="resume" disabled>Resume</button><button type="button" data-readalong="stop" disabled>Stop</button><button type="button" data-readalong="voices">Refresh voices</button></div><p class="readalong-status" role="status" data-readalong-status>Choose a local voice, then press Play.</p><div class="readalong-stage"><div class="readalong-viewport" tabindex="0" role="group" aria-label="Read-along pages"><div class="readalong-spread"></div></div></div><div class="readalong-page-controls"><button type="button" data-readalong="previous" aria-label="Previous read-along spread">← Previous</button><select data-readalong-page aria-label="Read-along spread">${model.screens.map((screen,i)=>`<option value="${i}">${escape(screen.label)}${screen.sceneNumbers?.length?' · Scene '+screen.sceneNumbers.join(', '):''}</option>`).join('')}</select><button type="button" data-readalong="next" aria-label="Next read-along spread">Next →</button></div><div class="readalong-transcript" aria-label="Readable page text"></div><p class="readalong-note" data-readalong-timing>Words highlight only when the selected device voice supplies word-boundary timing.</p><p class="readalong-note" data-readalong-availability></p><p class="readalong-note">No narration starts automatically. The reading edition uses current visible page text; print files are unchanged. Downloaded editions include artwork and text, with device speech rather than an embedded audiobook.</p></section>`;
 const find=selector=>container.querySelector(selector);
 function fit(){if(!alive)return;const viewport=find('.readalong-viewport'),spread=find('.readalong-spread'),width=model.screens[index].width||(model.screens[index].pageNumbers.length||1)*612,height=model.screens[index].height||612,factor=Math.min(1,viewport.clientWidth/width);spread.style.width=width+'px';spread.style.height=height+'px';spread.style.transform='translateX(-50%) scale('+factor+')';viewport.style.height=(height*factor)+'px';}
 function renderScreen(next){index=Math.max(0,Math.min(model.screens.length-1,next));const screen=model.screens[index];find('.readalong-spread').innerHTML=renderSpread(index);find('[data-readalong-page]').value=String(index);find('[data-readalong=previous]').disabled=index===0;find('[data-readalong=next]').disabled=index===model.screens.length-1;const text=screen.text;let cursor=0,html='';for(const word of text.matchAll(/\S+/g)){html+=escape(text.slice(cursor,word.index))+`<span class="readalong-word" data-word-start="${word.index}">${escape(word[0])}</span>`;cursor=word.index+word[0].length;}html+=escape(text.slice(cursor));find('.readalong-transcript').innerHTML=html||'<span class="readalong-note">This spread has no visible text to narrate.</span>';activeWord=null;fit();}
 const player=createReadAlongController({model,synth,Utterance,onState(state){
  if(!alive)return;if(state.screenIndex!==index&&state.status==='playing')renderScreen(state.screenIndex);
  find('[data-readalong-status]').textContent=state.message;
  find('[data-readalong=pause]').disabled=state.status!=='playing';find('[data-readalong=resume]').disabled=state.status!=='paused';find('[data-readalong=stop]').disabled=!['playing','paused'].includes(state.status);
  const running=['playing','paused'].includes(state.status);find('[data-readalong-voice]').disabled=running;find('[data-readalong-rate]').disabled=running;
  activeWord?.classList.remove('is-current');activeWord=state.wordStart===null?null:find('[data-word-start="'+state.wordStart+'"]');activeWord?.classList.add('is-current');
  if(activeWord){const transcript=find('.readalong-transcript');if(activeWord.offsetTop<transcript.scrollTop)transcript.scrollTop=activeWord.offsetTop;else if(activeWord.offsetTop+activeWord.offsetHeight>transcript.scrollTop+transcript.clientHeight)transcript.scrollTop=activeWord.offsetTop+activeWord.offsetHeight-transcript.clientHeight;}
  find('[data-readalong-timing]').textContent=state.boundaries===false?'This voice has not supplied word timing. Narration continues without word highlighting.':state.boundaries===true?'Word highlighting follows timing supplied by this device voice.':'Words highlight only when the selected device voice supplies word-boundary timing.';
 }});
 function refreshVoices(){if(!alive)return;const select=find('[data-readalong-voice]'),previous=select.value,voices=player.voices();select.innerHTML=voices.length?voices.map(voice=>`<option value="${escape(player.voiceKey(voice))}">${escape(voice.name)} · ${escape(voice.lang)}</option>`).join(''):'<option value="">No local voices available</option>';const voice=voices.find(voice=>player.voiceKey(voice)===previous)||voices.find(voice=>/^en(?:-|$)/i.test(voice.lang))||voices[0];select.value=voice?player.voiceKey(voice):'';player.selectVoice(select.value);find('[data-readalong=play]').disabled=!voice||!Utterance;find('[data-readalong-availability]').textContent=voice?'Uses only voices this browser identifies as local. Voice quality and timing vary by device.':'No local device voice is available. Enable a voice in your system settings and refresh voices; the pages remain readable. Remote browser voices are not offered.';}
 function navigate(next){player.stop();renderScreen(next);}
 const click=async event=>{const button=event.target.closest('[data-readalong]');if(!button)return;event.stopPropagation();switch(button.dataset.readalong){case 'play':player.play(index);break;case 'pause':player.pause();break;case 'resume':player.resume();break;case 'stop':player.stop();break;case 'voices':refreshVoices();break;case 'previous':navigate(index-1);break;case 'next':navigate(index+1);break;case 'export':if(onExport){player.stop();button.disabled=true;try{await onExport();}finally{if(alive)button.disabled=false;}}break;}};
 const change=event=>{event.stopPropagation();const el=event.target;if(el.hasAttribute('data-readalong-page'))navigate(Number(el.value));if(el.hasAttribute('data-readalong-voice'))player.selectVoice(el.value);if(el.hasAttribute('data-readalong-rate'))player.setRate(el.value);};
 const key=event=>{if(event.target.closest('input,textarea,select'))return;if(event.key==='ArrowLeft'||event.key==='ArrowRight'){event.preventDefault();event.stopPropagation();navigate(index+(event.key==='ArrowRight'?1:-1));}};
 container.addEventListener('click',click);container.addEventListener('change',change);container.addEventListener('keydown',key);synth?.addEventListener?.('voiceschanged',refreshVoices);globalThis.addEventListener?.('resize',fit);const observer=typeof ResizeObserver==='undefined'?null:new ResizeObserver(fit);observer?.observe(find('.readalong-viewport'));refreshVoices();renderScreen(index);
 return()=>{alive=false;player.dispose();observer?.disconnect();synth?.removeEventListener?.('voiceschanged',refreshVoices);globalThis.removeEventListener?.('resize',fit);container.removeEventListener('click',click);container.removeEventListener('change',change);container.removeEventListener('keydown',key);};
}

export function mountReadAlong(container,{getBook,renderPage,onExport,initialPage=1}){
 const model=buildReadAlongModel(getBook());
 return mountReadAlongView(container,{model,renderSpread:index=>model.screens[index].pages.map(page=>renderPage(page,page.number,1)).join(''),onExport,initialScreen:Math.max(0,model.screens.findIndex(screen=>screen.pageNumbers.includes(initialPage)))});
}
