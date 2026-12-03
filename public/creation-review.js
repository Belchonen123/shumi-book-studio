const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function creationReview(book,job){
 if(job?.workflow!=='guided'||job.bookId!==book.id||!job.checkpoint)return null;
 const kind=job.checkpoint.kind;
 if(!['manuscript','characters'].includes(kind))return null;
 const manuscript=kind==='manuscript',foundation=job.scope==='foundation';
 return {kind,tab:manuscript?'manuscript':'characters',title:manuscript?'Shape the story before the artwork.':'Set the cast before illustrating the pages.',
  description:manuscript?'Read and edit the manuscript, source notes and character details. Your saved story will guide the character reference.':'Review the faces, clothing and proportions. You can upload your own reference or refine this one. The saved reference will accompany every page-art request.',
  button:manuscript?'Approve story & continue':foundation?'Approve characters & finish setup':'Approve characters & start artwork',
  next:manuscript?'Next: create or review the character reference. No page illustrations will start yet.':foundation?'Next: finish this text-and-character setup. Illustrations can be started separately.':'Next: generate the missing illustrations in order, then open the storyboard for layout and review.',
  disabled:!manuscript&&!book.characterSheet};
}

export function creationReviewMarkup(book,job){
 const review=creationReview(book,job);if(!review)return '';
 return `<section class="guided-editor-checkpoint" aria-label="Guided creation checkpoint"><div><p class="eyebrow">GUIDED CREATION · ${review.kind==='manuscript'?'STORY REVIEW':'CHARACTER REVIEW'}</p><h3>${escape(review.title)}</h3><p>${escape(review.description)}</p><p class="fine">${escape(review.next)} Your edits are saved before continuing. This choice approves the next creation step, not publication.</p></div><div><button class="button" data-tab="${review.tab}">Review ${review.kind==='manuscript'?'manuscript':'characters'}</button><button class="button primary" data-action="production-continue" ${review.disabled?'disabled':''}>${escape(review.button)}</button></div></section>`;
}

// One ordered home for every editor tool. These are workspaces, not approval gates.
export const editorSections = [
 {id:'story',label:'Story',defaultTab:'manuscript',tools:[['writing','Writing pipeline'],['manuscript','Manuscript']]},
 {id:'artwork',label:'Artwork',defaultTab:'characters',tools:[['reference-style','Reference style'],['characters','Character studio'],['alternatives','Alternatives']]},
 {id:'design',label:'Design',defaultTab:'design',tools:[['format','Print format'],['storyboard','Storyboard'],['pages','Pages'],['design','Page designer'],['cover','Cover designer']]},
 {id:'review',label:'Review',defaultTab:'reader',tools:[['reader','Open book'],['readalong','Read along'],['review','Review & history']]},
 {id:'publish',label:'Publish',defaultTab:'metadata',tools:[['metadata','KDP details'],['proof','Preflight & export']]},
];

export function editorNavigation(tab,{hosted=false,guided=false}={}){
 const sections=editorSections.map(section=>({...section,tools:section.tools.filter(([id])=>
  !(hosted&&['writing','reference-style','alternatives'].includes(id))&&(!guided||['manuscript','characters'].includes(id))
 )})).filter(section=>section.tools.length);
 const active=sections.find(section=>section.tools.some(([id])=>id===tab))||sections[0];
 return {sections,active};
}

export function editorSectionTarget(sectionId,currentTab,remembered={},options={}){
 const section=editorNavigation(currentTab,options).sections.find(item=>item.id===sectionId);
 if(!section)return null;
 const allowed=id=>section.tools.some(([key])=>key===id);
 return [currentTab,remembered[sectionId],section.defaultTab].find(allowed)||section.tools[0][0];
}

export function editorNavigationMarkup(tab,options={}){
 const {sections,active}=editorNavigation(tab,options);
 return `<div class="editor-tabs editor-navigation" role="navigation" aria-label="Book workspace">
  <div class="editor-section-tabs" role="group" aria-label="Editing sections">${sections.map(section=>`<button type="button" data-editor-section="${section.id}" aria-pressed="${active.id===section.id}" class="${active.id===section.id?'active':''}">${section.label}</button>`).join('')}</div>
  <div class="editor-tool-row"><div class="editor-tool-tabs" role="group" aria-label="${active.label} tools">${active.tools.map(([id,label])=>`<button type="button" data-tab="${id}" class="${tab===id?'active':''}" ${tab===id?'aria-current="page"':''}>${label}</button>`).join('')}</div>
  ${options.checkpoint?`<button type="button" class="editor-guided-toggle" data-action="toggle-editing-tools">${options.guided?'Show all editing tools':'Return to guided tools'}</button>`:''}</div>
  <span id="editor-progress" role="status" aria-live="polite"></span>
 </div>`;
}
