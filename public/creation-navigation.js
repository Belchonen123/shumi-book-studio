/** Navigation is deliberately independent of generation and approval APIs. */
export const creationStageNames=Object.freeze(['Brief','Story','Characters','Artwork','Layout & review']);
const tabs=['','manuscript','characters','design','storyboard'];
const active=new Set(['queued','running','pausing']);
export function canEditDuringProduction(job){return Boolean(job&&(job.active||active.has(job.status))&&job.bookReady!==false&&job.stage==='illustration'&&job.completedImages>0);}
const guidance=[
 {selector:'[name="title"]',message:'Shape the brief here. Your existing form entries stay in place.'},
 {selector:'[name="storyDirection"], [name="age"]',message:'Set the reading age and story direction here. Create the story draft when your brief is ready; then this step opens its editable manuscript.'},
 {selector:'[name="style"]',message:'Choose the illustration style here. After the story is drafted, this step opens the character studio to generate, upload or refine the cast reference.'},
 {selector:'[name="quality"]',expand:'.creation-settings',message:'Choose artwork quality here. Scene illustrations follow the manuscript and character reference. Opening this step does not start image generation.'},
 {selector:'[name="layout"]',expand:'.creation-settings',message:'Choose the initial page layout and print format here. Once a book exists, this step opens its storyboard and editable pages.'}
];

/** Callers supply only a context explicitly created or selected for this brief. */
export function creationStepIntent(value,context={}){
 const step=Number(value);
 if(!Number.isInteger(step)||step<0||step>=creationStageNames.length)throw new Error('Choose an existing creation stage.');
 const brief={kind:'brief',step,...guidance[step]};
 if(step===0)return brief;
 const job=context.job;
 const exactJob=context.scope==='job'&&context.jobId&&job?.id===context.jobId;
 const sameBrief=context.scope==='studio'&&context.valid===true&&typeof context.storyId==='string'&&context.storyId.length>0&&context.storyId===context.contextStoryId;
 if(!exactJob&&!sameBrief){
  if(context.scope==='job')return {kind:'jobs',step,jobId:context.jobId||null,message:'This production context has changed. Review its latest saved status on the production desk.'};
  return brief;
 }
 if(context.jobId&&(!job||context.jobId!==job.id))return {kind:'jobs',step,jobId:context.jobId,message:'Refresh this production job before opening its saved work.'};
 if(job){
  if(context.bookId&&job.bookId&&context.bookId!==job.bookId)return {...brief,message:'This brief and saved book no longer match. Choose the intended book from My books.'};
  if((job.active||active.has(job.status))&&!canEditDuringProduction(job)||!job.bookId||job.bookReady===false)return {kind:'jobs',step,jobId:job.id,message:job.active||active.has(job.status)?'This book is still being created. Follow its progress or pause to edit on the production desk.':'The saved book is not ready to open yet. Review this job on the production desk.'};
  const checkpointStage=job.checkpoint?.kind==='manuscript'?1:job.checkpoint?.kind==='characters'?2:null;
  if(checkpointStage!==null&&step>checkpointStage)return {kind:'book',step:checkpointStage,requestedStep:step,bookId:job.bookId,job,tab:tabs[checkpointStage],stageNavigation:true,message:checkpointStage===1?'Review the story checkpoint first. Character and artwork requests remain paused until you approve it.':'Review the character checkpoint first. Page artwork remains paused until you approve the reference.'};
  return {kind:'book',step,bookId:job.bookId,job,tab:tabs[step],stageNavigation:true};
 }
 if(context.bookId)return {kind:'book',step,bookId:context.bookId,tab:tabs[step],stageNavigation:true};
 return brief;
}

/** Reveal existing controls without rebuilding the form or submitting it. */
export function focusCreationBrief(container,intent){
 const form=container.querySelector('#generate-form')||container.querySelector('[data-creation-story]');
 if(!form)return false;
 if(intent.expand){const details=form.querySelector(intent.expand);if(details)details.open=true;}
 const reference=intent.step===2?form.querySelector('[name="referenceStyle"]'):null,usesReference=Boolean(reference?.value);
 const field=usesReference?reference:form.querySelector(intent.selector)||form.querySelector('[name="title"]');
 field?.scrollIntoView?.({block:'center',behavior:'smooth'});field?.focus?.({preventScroll:true});
 let status=container.querySelector('[data-creation-navigation-status]');
 if(!status&&container.ownerDocument?.createElement){status=container.ownerDocument.createElement('p');status.dataset.creationNavigationStatus='';status.className='creation-navigation-status';status.setAttribute('role','status');status.setAttribute('aria-live','polite');const stepper=container.querySelector('.creation-steps');if(stepper)stepper.after(status);else form.prepend(status);}
 if(status)status.textContent=usesReference?'Visual style comes from this reference preset. After the story is drafted, Characters opens the studio to create, upload or refine the cast.':intent.message||'';
 for(const button of container.querySelectorAll('[data-creation-step]')){const current=Number(button.dataset.creationStep)===intent.step;button.closest('li')?.classList.toggle('is-current',current);if(current)button.setAttribute('aria-current','step');else button.removeAttribute('aria-current');}
 return true;
}

/** Bind once per studio render; the cleanup prevents duplicate navigation. */
export function bindCreationNavigation(container,{getContext=()=>({}),beforeNavigate=()=>{},onOpenBook,onJobs,onBrief,toast=()=>{}}={}){
 let navigating=false;
 const click=async event=>{
  const button=event.target.closest?.('[data-creation-step]');if(!button||!container.contains(button)||button.dataset.creationJob!==undefined)return;
  event.preventDefault();event.stopPropagation();if(navigating)return;navigating=true;
  try{
   await beforeNavigate();const context=await getContext(button),intent=creationStepIntent(button.dataset.creationStep,context);
   if(intent.kind==='brief'){if(onBrief)await onBrief(intent);else if(!focusCreationBrief(container,intent))toast(intent.message);}
   else{if(intent.message)toast(intent.message);if(intent.kind==='jobs')await onJobs?.(intent.jobId);else await onOpenBook?.(intent.bookId,{tab:intent.tab,job:intent.job,stageNavigation:true});}
  }catch(error){toast(error.message,true);}finally{navigating=false;}
 };
 container.addEventListener('click',click);return()=>container.removeEventListener('click',click);
}
