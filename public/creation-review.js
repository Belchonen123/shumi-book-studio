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
