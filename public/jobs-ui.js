import {normalizeSceneCount,sceneCountFor,productionRequestCount} from './book-length.js';
import {creationStepIntent,focusCreationBrief,canEditDuringProduction} from './creation-navigation.js';
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const activeStates=new Set(['queued','running','pausing']);
const labels={queued:'Queued',running:'Creating',pausing:'Finishing current request',paused:'Paused for editing',interrupted:'Interrupted · review needed',failed:'Request stopped',limit_reached:'Request limit reached',blocked:'Review needed',complete:'Ready to edit'};
export function creationPlan({workflow='guided',mode='book',quality='draft',writingMode='standard',sceneCount,requestLimit,durableJobs=true}={}){
 if(!['guided','automatic'].includes(workflow)||!['book','foundation','outline'].includes(mode)||!['draft','print'].includes(quality)||!['standard','polished'].includes(writingMode))throw new Error('Choose a supported creation plan.');
 normalizeSceneCount(sceneCount);
 if(mode==='outline')return {workflow,mode,scope:'foundation',quality,requestLimit:0,paid:false};
 if(workflow==='guided'&&!durableJobs)throw new Error('Guided approval checkpoints are available in the local studio. Choose Automatic in this workspace.');
 if(writingMode==='polished'&&!durableJobs)throw new Error('Connected writing is available in the local studio.');
 const scope=mode==='foundation'?'foundation':'book',limit=requestLimit===undefined||requestLimit===''?productionRequestCount({scope,writingMode,sceneCount}):Number(requestLimit);
 if(!Number.isInteger(limit)||limit<1||limit>50)throw new Error('Choose a whole-number request limit from 1 to 50.');
 return {workflow,mode,scope,quality,requestLimit:limit,paid:true,...(writingMode==='polished'?{writingMode}:{})};
}
export function creationStepper(current=0,{jobId}={}){return `<ol class="creation-steps" aria-label="Book creation stages">${['Brief','Story','Characters','Artwork','Layout & review'].map((name,index)=>`<li class="${index===current?'is-current':index<current?'is-complete':''}"><button type="button" data-creation-step="${index}" ${jobId?`data-creation-job="${escape(jobId)}"`:''} ${index===current?'aria-current="step"':''} aria-label="Go to ${escape(name)} stage"><span aria-hidden="true">${index+1}</span><b>${name}</b><span class="creation-step-link" aria-hidden="true">↗</span></button></li>`).join('')}</ol>`;}
export function bookEntryTab(book){if(book.mode==='outline'||!book.characterSheet)return 'manuscript';return book.scenes?.length&&book.scenes.every(scene=>scene.image)?'storyboard':'characters';}
export function jobNextAction(job){
 const p=jobPresentation(job);
 if(canEditDuringProduction(job))return 'Edit completed pages now while the remaining artwork continues. Save and load new artwork in the editor as it arrives.';
 if(p.active)return job.status==='pausing'?'The current request will finish, then you can edit.':'Creation is running. Keep this computer on, or pause after the current request to edit.';
 if(p.checkpoint)return p.checkpoint.kind==='manuscript'?'Read and edit the story, then approve it to create the character reference.':'Review the character reference, then approve the next step.';
 if(job.status==='complete')return job.scope==='foundation'?'Review your story and characters. Continue from My books when you want illustrations.':'Open the book to review the artwork and page layout.';
 if(p.requiresRetry)return job.bookReady===false?'Review the failure details before deciding whether to retry this paid step.':'Check the saved book and failure details before deciding whether to retry this paid step.';
 if(job.status==='limit_reached')return 'Review AI spending controls, then increase the limit if you want creation to continue.';
 return job.error?(job.bookReady===false?'Review the issue below. The book is not ready to open yet.':'Review the saved work and the issue below, then continue when ready.'):(job.bookReady===false?'Review your brief, then continue when ready.':'Review the saved work, then continue when ready.');
}
export function jobBriefMarkup(job,story){
 const o=job.options||{},count=sceneCountFor({sceneCount:job.totalImages??o.sceneCount}),fields=[['Story',story?.title?story.title+(story.reference?' · '+story.reference:''):'Selected Bible story'],['Reading age',o.age?'Ages '+o.age:'See saved book'],['Story length',count+' scenes'],['Layout',({overlay:'Artwork on each story page',facing:'Facing text and artwork',single:'Story pages with blank backs'})[o.layout]||'See saved book'],['Author',o.author||'Not specified'],['Illustration style',o.referenceStyle?.id==='playground-picturebook'?'Playground picture-book reference':o.style||'See saved book']];
 return `<details class="job-details" data-job-brief="${escape(job.id)}"><summary>Saved book brief</summary><p><strong>${escape(job.title||o.title||'Your book')}</strong></p><dl>${fields.map(([name,value])=>`<dt>${escape(name)}</dt><dd>${escape(value)}</dd>`).join('')}</dl>${o.storyDirection?`<p style="white-space:pre-wrap">${escape(o.storyDirection)}</p>`:''}<p class="fine">These are the settings saved for this creation run. Opening the brief does not start a new book or generate content.</p></details>`;
}
export function checkpointInput(job,expected){
 const current=job.checkpoint;
 if(job.active||activeStates.has(job.status)||!current||!['manuscript','characters'].includes(current.kind))throw new Error('This job is not waiting for a story or character approval. Refresh its status.');
 if(!expected||current.kind!==expected.kind||current.revision!==expected.revision||(current.referenceFile??null)!==(expected.referenceFile??null))throw new Error('The saved draft changed. Reopen and review the latest version before approving it. No next-stage request was sent.');
 return {approval:{kind:current.kind,revision:current.revision,referenceFile:current.referenceFile??null}};
}
export function jobPresentation(job){
 const active=job.active===true||activeStates.has(job.status);
 const checkpoint=!active&&job.bookReady!==false&&job.checkpoint&&['manuscript','characters'].includes(job.checkpoint.kind)?job.checkpoint:null;
 const stage=checkpoint?.kind==='manuscript'?1:checkpoint?.kind==='characters'?2:job.status==='complete'?(job.scope==='foundation'?2:4):job.stage==='characters'?2:job.stage==='illustration'?3:1;
 const tab=checkpoint?.kind==='manuscript'?'manuscript':checkpoint?.kind==='characters'?'characters':job.status==='complete'&&job.scope!=='foundation'?'storyboard':stage<=1?'manuscript':stage>=3?'storyboard':'characters';
 const storySaved=job.bookReady===true,castSaved=storySaved&&Boolean(job.referenceFile);
 const writingStage=({writing_plan:'Planning the story',manuscript:'Drafting the manuscript',writing_critique:'Reviewing the complete draft',writing_revision:'Polishing targeted scenes'})[job.stage];
 return {active,checkpoint,stage,tab,storySaved,castSaved,foundationSaved:Number(storySaved)+Number(castSaved),label:checkpoint?(checkpoint.kind==='manuscript'?'Review your story':'Review your characters'):active&&job.writingMode==='polished'&&writingStage?writingStage:labels[job.status]||'Review needed',used:Number(job.requestsUsed)||0,limit:Number(job.requestLimit)||0,images:Number(job.completedImages)||0,totalImages:sceneCountFor({sceneCount:job.totalImages??job.sceneCount??job.options?.sceneCount}),canApprove:Boolean(checkpoint),canResume:!active&&job.status!=='complete'&&!checkpoint,requiresRetry:job.requiresRetryConfirmation===true};
}
export function resumeJobInput(job,limit,confirmed){
 const value=Number(limit);
 if(!Number.isInteger(value)||value<1||value>50||value<Number(job.requestLimit))throw new Error('Use a whole-number request limit from '+job.requestLimit+' to 50. Previous attempts remain counted.');
 if(job.requiresRetryConfirmation&&!confirmed)throw new Error('Review the saved book and authorize the unresolved retry first. The earlier request may still have been billed.');
 return {requestLimit:value,...(confirmed?{confirmRetry:true}:{})};
}
export function createJobDesk({api,toast,openBook,onBooksChanged,isJobsView,navigate,getStory=()=>null}){
 let jobs=[],timer=null,refreshing=false,error='',selectedId=null,initialized=false,starting=false,pendingPaint=false,pendingStart=null;
 const storageKey='shumi-pending-production-start';
 try{const stored=JSON.parse(sessionStorage.getItem(storageKey)||'null');if(stored?.clientRequestId&&stored?.input)pendingStart=stored;}catch{}
 const rememberStart=()=>{try{if(pendingStart)sessionStorage.setItem(storageKey,JSON.stringify(pendingStart));else sessionStorage.removeItem(storageKey);}catch{}};
 const busyIds=new Set(),seen=new Map();
 const byId=id=>jobs.find(j=>j.id===id);
 const button=(label,attrs='',primary=false)=>`<button class="button${primary?' primary':''}" ${attrs}>${label}</button>`;
 function controls(job,expanded=false){const p=jobPresentation(job),id=escape(job.id),busy=busyIds.has(job.id)?'disabled':'';
  const openLabel={manuscript:'Open manuscript',characters:'Open character studio',storyboard:'Review layout & artwork'}[p.tab];
  let html=!expanded&&job.bookId&&job.bookReady!==false&&(!p.active||canEditDuringProduction(job))?button(openLabel,`data-job-open="${id}" data-job-tab="${p.tab}" ${busy}`,Boolean(p.checkpoint)):'';
  if(p.active)html+=button(job.status==='pausing'?'Pausing…':canEditDuringProduction(job)?'Pause production':'Pause to edit',`data-job-pause="${id}" ${busy} ${job.status==='pausing'?'disabled':''}`);
  if(!expanded&&p.canResume)html+=button('Review & resume',`data-job-review="${id}"`,true);
  return html;
 }
 function editorEntry(job){
  const p=jobPresentation(job),ready=Boolean(job.bookId)&&job.bookReady!==false,disabled=p.active&&!canEditDuringProduction(job)||busyIds.has(job.id);
  const title=escape(job.title||'New book'),helpId='job-editor-help-'+escape(job.id);
  const help=canEditDuringProduction(job)?'Edit completed pages while the remaining illustrations generate.':!ready?'The editor will be available once the manuscript is saved.':job.status==='pausing'?'The current request is finishing. Open editor will be available as soon as it is saved.':p.active?'Pause creation below to edit after the current request is saved.':'';
  const attrs=`data-job-open="${escape(job.id)}" ${disabled?'disabled':''} ${help?`aria-describedby="${helpId}"`:''}`;
  return {title:ready?`<button type="button" class="job-title-button" ${attrs} aria-label="Open editor for ${title}">${title}</button>`:title,
   action:`<div class="job-editor-entry">${ready?button('Open editor',`type="button" ${attrs}`,!disabled):''}${help?`<p id="${helpId}" class="job-editor-help">${help}</p>`:''}</div>`};
 }
 function approvalPanel(job){const p=jobPresentation(job);if(!p.checkpoint)return '';const story=p.checkpoint.kind==='manuscript',next=story?'Create the character reference next. No page illustrations start until you approve that reference.':job.scope==='foundation'?'Finish this story-and-characters plan. No page illustrations are requested.':'Create missing scene illustrations using this saved reference. Review every image afterwards.',label=story?'Approve story & create characters':job.scope==='foundation'?'Approve characters & finish foundation':'Approve characters & start artwork';
  return `<section class="creation-approval"><p class="eyebrow">YOUR REVIEW · REVISION ${p.checkpoint.revision}</p><h3>${story?'Read the story before creating its cast.':'Set the characters before illustrating the story.'}</h3><p>${story?'Open the manuscript to read and edit the scenes, check the source references and shape the wording.':'Open Character studio to inspect faces, clothing and details. Edit or upload the reference before continuing.'}</p><p class="fine">${next} ${story?'If a reference is needed, creating it is a paid AI request.':job.scope==='foundation'?'This approval does not call AI.':'Each remaining illustration is a paid AI request within this job’s existing limit.'}</p>${button(label,`data-job-approve="${escape(job.id)}" data-job-checkpoint="${escape(JSON.stringify(p.checkpoint))}" ${busyIds.has(job.id)?'disabled':''}`,true)}<p class="fine">Approval advances creation. It is not a rights, source-accuracy or publication approval.</p></section>`;
 }
 function banner(){let el=document.querySelector('#job-progress');if(isJobsView()){if(el)el.hidden=true;return;}if(!el){el=document.createElement('section');el.id='job-progress';el.className='production-progress job-progress';document.querySelector('main header').after(el);}
  const job=byId(selectedId)||jobs.find(j=>jobPresentation(j).active)||jobs.find(j=>j.status!=='complete')||jobs[0];
  el.hidden=!job&&!error;if(el.hidden)return;
  if(!job){el.innerHTML=`<div><p class="eyebrow">PRODUCTION CONNECTION</p><strong role="status">${escape(error)}</strong><p class="fine">Work on the local server may continue. Reconnect before starting another job.</p></div>${button('View production','data-job-review=""')}`;return;}
  const p=jobPresentation(job);
  el.innerHTML=`<div><p class="eyebrow">${escape(p.label)} · LOCAL PRODUCTION</p><strong role="status" aria-live="polite">${escape(error||job.error||job.message||job.title||'Creating your book')}</strong><p class="fine">${job.scope==='foundation'?`Foundation draft · Story ${p.storySaved?'saved':'pending'} · Characters ${p.castSaved?'saved':'pending'}`:`${p.images} / ${p.totalImages} illustrations saved`}. ${p.active?'You can close this tab; keep the local server and computer running.':'Every completed result is saved and editable.'}</p></div><div class="production-actions">${controls(job)}${button('Production desk','data-job-review=""')}</div>`;
 }
 function paintCards(force=false){const container=document.querySelector('#job-list');if(!container)return;
  // Polls never replace a publisher's in-progress limit/retry input.
  if(!force&&container.contains(document.activeElement)&&document.activeElement.matches('input')){pendingPaint=true;return;}
  pendingPaint=false;
  const drafts=new Map([...container.querySelectorAll('[data-job-card]')].map(card=>[card.dataset.jobCard,{limit:card.querySelector('[data-job-limit]')?.value,confirmed:card.querySelector('[data-job-confirm]')?.checked,attempt:card.dataset.jobAttempt}]));
  container.innerHTML=jobs.length?jobs.map(job=>{const p=jobPresentation(job),id=escape(job.id),draft=drafts.get(job.id),limit=draft?.limit??job.requestLimit,entry=editorEntry(job);
   return `<article class="panel job-card creation-job-card" data-job-card="${id}" data-job-attempt="${escape(job.activeStep?.attemptId||'')}"><div class="job-card-head"><div><span class="badge ${p.active?'':'review'}">${escape(p.label)}</span><h2>${entry.title}</h2><p>${job.workflow==='guided'?'Guided creation · review at each foundation stage':'Automatic creation · review the results'} · ${job.scope==='foundation'?'Story + characters only':'Complete illustrated draft'}</p>${entry.action}</div><div class="job-count">${job.scope==='foundation'?`<strong>${p.foundationSaved}<small> / 2</small></strong><span>foundation stages saved</span><small>Story: ${p.storySaved?'saved':'pending'}<br>Characters: ${p.castSaved?'saved':'pending'}</small>`:`<strong>${p.images}<small> / ${p.totalImages}</small></strong><span>illustrations saved</span>`}</div></div>${creationStepper(p.stage,{jobId:job.id})}${jobBriefMarkup(job,getStory(job.options?.storyId))}<p class="job-message" role="status">${escape(job.message||'Preparing creation')}</p><p class="creation-next-step"><strong>Next:</strong> ${escape(jobNextAction(job))}</p>${job.error?`<section class="status-note job-failure" role="alert"><strong>What needs attention</strong><p>${escape(job.error)}</p></section>`:''}${p.stage>=3&&job.scope!=='foundation'?`<progress max="${p.totalImages}" value="${p.images}" aria-label="Saved scene illustrations"></progress><p class="fine">${p.images} of ${p.totalImages} scene illustrations saved. Generated artwork still needs your review.</p>`:''}<div class="job-card-actions">${controls(job,true)}</div>${approvalPanel(job)}${p.canResume?`<form class="job-resume" data-job-resume="${id}" data-job-attempt="${escape(job.activeStep?.attemptId||'')}"><details class="job-details" data-job-request-settings ${job.status==='limit_reached'?'open':''}><summary>AI spending controls</summary><label class="field">Total request limit for this job<input data-job-limit type="number" min="${p.limit}" max="50" step="1" value="${escape(limit)}" required></label><p class="field-help">${p.used} attempts already count toward this limit. Increase it only if you want to authorize more requests. This limits requests, not dollars; individual request costs vary.</p></details>${p.requiresRetry?`<div class="job-retry-notice"><strong>The last request has an uncertain outcome.</strong><p>It may have been billed even if no result was saved. ${job.bookReady===false?'The book is not ready to open; review the failure and usage details before retrying.':'Open the saved book and check it before retrying.'}</p><label><input data-job-confirm type="checkbox" ${draft?.confirmed&&draft.attempt===(job.activeStep?.attemptId||'')?'checked':''} required> I reviewed ${job.bookReady===false?'the job details':'the saved book'} and authorize retrying the unresolved step.</label></div>`:''}${button(p.requiresRetry?'Authorize retry & resume':'Resume missing work',`type="submit" ${busyIds.has(job.id)?'disabled':''}`,true)}</form>`:''}<details class="job-details"><summary>AI usage & technical details</summary><p>${p.used} of ${p.limit} requests used · ${job.quality==='print'?'Print-target':'Draft'} image quality.<br>Started ${escape(new Date(job.createdAt).toLocaleString())}<br>Updated ${escape(new Date(job.updatedAt).toLocaleString())}<br>Job ${id}</p><p>Attempt counts include failed and interrupted requests. No automatic retry is made after an uncertain result. The cap limits requests, not dollars.</p></details></article>`;
  }).join(''):'<div class="empty"><h2>Ready when you are.</h2><p>Start a book from Create a book. Its next step and saved work will appear here.</p><button class="button primary" data-go="studio">Choose a story</button></div>';
 }
 function render(container){container.innerHTML=`<div class="intro"><div><p class="eyebrow">CREATION THAT KEEPS ITS PLACE</p><h1>Your book, one step at a time.</h1><p>Review the story, establish the characters, then create artwork and refine the pages.</p></div><button class="button" data-job-refresh>Refresh status</button></div><details class="job-details production-help"><summary>About automatic creation</summary><div class="production-explainer"><div><strong>Close the tab, keep creating.</strong><p>Local jobs run while this server and computer stay on. A server restart pauses unfinished work for your review.</p></div><div><strong>You control the next request.</strong><p>Generation is paid through your OpenAI account. Spending controls and detailed usage are available with each book below.</p></div><div><strong>Guided creation waits for you.</strong><p>Approve the story before the character sheet, and approve the cast before page illustrations. Automatic mode skips these creation checkpoints.</p></div></div></details><p id="jobs-connection" class="status-note" ${error?'':'hidden'}>${escape(error)}</p><div id="pending-job-start"></div><div id="job-list"></div>`;paintPending();paintCards(true);banner();}
 function paintPending(){const el=document.querySelector('#pending-job-start');if(!el)return;el.hidden=!pendingStart;el.innerHTML=pendingStart?`<div class="status-note"><strong>Confirming your last start request</strong><p>The result of starting ${escape(pendingStart.input.options?.title||'your saved book')} has not been confirmed. Retrying uses the same saved request ID so it cannot create a second job.</p>${button('Check status','data-job-refresh')} ${button('Retry the same start request','data-job-retry-start',true)}</div>`:'';}
 async function refresh(){if(refreshing)return;refreshing=true;try{const next=await api('/api/jobs');if(!Array.isArray(next))throw new Error('Production status was unavailable.');error='';let changed=false;
  for(const job of next){const before=seen.get(job.id);if(before!==undefined&&before!==job.status){changed=true;if(job.checkpoint)toast((job.title||'Your book')+(job.checkpoint.kind==='manuscript'?' is ready for story review.':' is ready for character review.'));else if(job.status==='complete')toast((job.title||'Your book')+' has finished generation. Review the saved work next.');}seen.set(job.id,job.status);}
  const different=JSON.stringify(jobs)!==JSON.stringify(next);jobs=next;if(pendingStart&&jobs.some(j=>j.clientRequestId===pendingStart.clientRequestId)){pendingStart=null;rememberStart();}banner();paintPending();if(isJobsView()&&(different||pendingPaint))paintCards();const note=document.querySelector('#jobs-connection');if(note)note.hidden=true;if(changed)await onBooksChanged();initialized=true;
 }catch(err){error=err.message||'Cannot reach local production.';banner();const note=document.querySelector('#jobs-connection');if(note){note.hidden=false;note.textContent=error;}}finally{refreshing=false;}}
 function schedule(){clearTimeout(timer);timer=setTimeout(async()=>{await refresh();schedule();},2000);}
 async function openExisting(bookId){
  // A fresh, read-only lookup must succeed before the library can start more work.
  // Unlike polling refresh(), lookup failures propagate to the caller.
  const next=await api('/api/jobs');
  if(!Array.isArray(next))throw new Error('Could not check saved creation progress. Try again before starting a new run.');
  jobs=next;error='';initialized=true;
  const existing=jobs.find(job=>job.bookId===bookId&&job.status!=='complete');
  if(!existing)return null;
  focusJob(existing.id);
  toast('Opened your saved creation progress. No new generation was started.');
  return existing;
 }
 async function start(input){
  if(starting)throw new Error('Your production job is being saved. Please wait.');
  starting=true;let attemptedId=null;
  try{
   if(pendingStart){
    const previousId=pendingStart.clientRequestId;await refresh();
    const existing=jobs.find(j=>j.clientRequestId===previousId);
    if(existing){selectedId=existing.id;banner();toast('Your earlier production request is already saved.');return existing;}
    if(pendingStart&&JSON.stringify(input)!==JSON.stringify(pendingStart.input)){navigate('jobs');throw new Error('Review the previous unconfirmed start request on the production desk before starting a different book.');}
   }
   if(!pendingStart){pendingStart={clientRequestId:crypto.randomUUID(),input};rememberStart();}
   attemptedId=pendingStart.clientRequestId;
   const job=await api('/api/jobs','POST',{...pendingStart.input,clientRequestId:attemptedId});
   pendingStart=null;rememberStart();selectedId=job.id;jobs=[job,...jobs.filter(x=>x.id!==job.id)];seen.set(job.id,job.status);banner();paintPending();await refresh();toast('Production saved. You can follow it on the production desk.');return job;
  }catch(err){
   // Validation failures are definitive; a lost response retains the same creation ID.
   if(err.status>=400&&err.status<500){pendingStart=null;rememberStart();}
   // Another tab may have created the run after the library's fresh lookup.
   if(err.status===409&&input.bookId&&err.job?.id&&err.job.bookId===input.bookId&&err.job.status&&err.job.status!=='complete'){
    const existing=err.job;selectedId=existing.id;jobs=[existing,...jobs.filter(job=>job.id!==existing.id)];seen.set(existing.id,existing.status);banner();
    toast('This book already has saved creation progress. Opened it for review.');return existing;
   }
   if(attemptedId&&!(err.status>=400&&err.status<500)){await refresh();const recovered=jobs.find(j=>j.clientRequestId===attemptedId);if(recovered){pendingStart=null;rememberStart();selectedId=recovered.id;banner();toast('Your production request was saved successfully.');return recovered;}}
   if(pendingStart)navigate('jobs');
   throw err;
  }finally{starting=false;paintPending();}
 }
 async function act(id,action,input={}){if(busyIds.has(id))return;busyIds.add(id);const approval=document.querySelector(`[data-job-resume="${id}"] [data-job-confirm]`);if(approval)approval.checked=false;paintCards(true);try{const job=await api('/api/jobs/'+id+'/'+action,'POST',input);selectedId=id;jobs=jobs.map(j=>j.id===id?job:j);banner();paintCards(true);await refresh();}catch(err){toast(err.message,true);await refresh();}finally{busyIds.delete(id);banner();paintCards(true);}}
 async function approve(id,expected={}){
  if(busyIds.has(id))throw new Error('This job is already being updated.');busyIds.add(id);paintCards(true);
  try{const latest=await api('/api/jobs/'+id);jobs=jobs.map(job=>job.id===id?latest:job);const checkpoint=latest.checkpoint;
   if(expected.bookId&&(latest.bookId!==expected.bookId||checkpoint?.revision!==expected.revision||checkpoint?.kind!==expected.kind))throw new Error('The saved draft or approval stage changed. Reopen the latest creation step before approving it. No next-stage request was sent.');
   const input=checkpointInput(latest,expected.checkpoint||{kind:expected.kind,revision:expected.revision,referenceFile:checkpoint?.referenceFile??null});
   const updated=await api('/api/jobs/'+id+'/resume','POST',input);selectedId=id;jobs=jobs.map(job=>job.id===id?updated:job);banner();await onBooksChanged();await refresh();return updated;
  }catch(err){await refresh();throw err;}finally{busyIds.delete(id);banner();paintCards(true);}
 }
 const stageNavigating=new Set();
 const openingIds=new Set();
 async function openJob(id){
  if(openingIds.has(id))return;openingIds.add(id);
  try{
   const latest=await api('/api/jobs/'+encodeURIComponent(id));
   if(!latest||latest.id!==id)throw new Error('This creation run is unavailable. Refresh Production and try again.');
   jobs=jobs.map(job=>job.id===id?latest:job);selectedId=id;banner();if(isJobsView())paintCards();
   if(!latest.bookId||latest.bookReady===false){toast('The manuscript has not been saved yet. The editor will be available when it is ready.');return;}
   if(jobPresentation(latest).active&&!canEditDuringProduction(latest)){toast(latest.status==='pausing'?'The current request is finishing. Open editor will be available when it is saved.':'Pause creation before opening the editor. Your current request will finish and be saved.');return;}
   await openBook(latest.bookId,{tab:jobPresentation(latest).tab,job:latest});
  }finally{openingIds.delete(id);}
 }
 function focusJob(id){if(id)selectedId=id;navigate('jobs');document.querySelector(`[data-job-card="${selectedId}"]`)?.scrollIntoView({block:'start',behavior:'smooth'});}
 async function navigateStage(id,step){
  if(stageNavigating.has(id))return;stageNavigating.add(id);
  try{
   const latest=await api('/api/jobs/'+encodeURIComponent(id));if(!latest||latest.id!==id)throw new Error('This production job is no longer available. Refresh the production desk.');
   jobs=jobs.map(job=>job.id===id?latest:job);selectedId=id;
   if(Number(step)===0){navigate('jobs');const brief=document.querySelector(`[data-job-brief="${id}"]`);if(brief){brief.open=true;brief.scrollIntoView?.({block:'nearest',behavior:'smooth'});brief.querySelector?.('summary')?.focus?.();}return;}
   const intent=creationStepIntent(step,{scope:'job',jobId:id,bookId:latest.bookId,job:latest});
   if(intent.message)toast(intent.message);
   if(intent.kind==='book')await openBook(intent.bookId,{tab:intent.tab,job:intent.job,stageNavigation:true});
   else if(intent.kind==='jobs')focusJob(id);
   else{navigate('studio');const container=document.querySelector('#content');if(container)focusCreationBrief(container,intent);}
  }catch(error){toast(error.message,true);focusJob(id);}finally{stageNavigating.delete(id);}
 }
 document.addEventListener('click',async e=>{const el=e.target.closest('[data-job-open],[data-job-pause],[data-job-review],[data-job-refresh],[data-job-retry-start],[data-job-approve],[data-creation-job]');if(!el)return;try{if(el.hasAttribute('data-creation-job')){e.preventDefault?.();await navigateStage(el.dataset.creationJob,el.dataset.creationStep);}else if(el.hasAttribute('data-job-approve')){await approve(el.dataset.jobApprove,{checkpoint:JSON.parse(el.dataset.jobCheckpoint)});}else if(el.hasAttribute('data-job-retry-start')){if(pendingStart)await start(pendingStart.input);}else if(el.hasAttribute('data-job-open')){await openJob(el.dataset.jobOpen);}else if(el.hasAttribute('data-job-pause'))await act(el.dataset.jobPause,'pause');else if(el.hasAttribute('data-job-refresh'))await refresh();else{if(el.dataset.jobReview)selectedId=el.dataset.jobReview;navigate('jobs');document.querySelector(`[data-job-card="${selectedId}"]`)?.scrollIntoView({block:'start',behavior:'smooth'});}}catch(err){toast(err.message,true);}});
 document.addEventListener('submit',async e=>{const form=e.target.closest('[data-job-resume]');if(!form)return;e.preventDefault();const job=byId(form.dataset.jobResume);if(!job)return;try{if(job.requiresRetryConfirmation&&form.dataset.jobAttempt!==(job.activeStep?.attemptId||'')){const approval=form.querySelector('[data-job-confirm]');if(approval)approval.checked=false;paintCards(true);throw new Error('A new unresolved attempt needs your review. Check the latest saved book before authorizing its retry.');}const input=resumeJobInput(job,form.querySelector('[data-job-limit]').value,form.querySelector('[data-job-confirm]')?.checked===true);await act(job.id,'resume',input);}catch(err){toast(err.message,true);}});
 document.addEventListener('focusout',e=>{if(pendingPaint&&e.target.closest?.('#job-list'))queueMicrotask(()=>{if(pendingPaint&&isJobsView())paintCards();});});
 return {start,openExisting,render,refresh,approve,focusJob,navigateStage,syncBanner:banner,async init(){await refresh();schedule();},get jobs(){return jobs;},get initialized(){return initialized;}};
}
