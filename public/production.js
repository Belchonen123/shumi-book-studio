import {sceneCountFor} from './book-length.js';
// Sequential, resumable orchestration over the revision-checked book API.
// A retry always requires a new user action. Existing artwork is never replaced.
export async function produceBook({api,options,bookId,quality='draft',scope='book',onProgress=()=>{},shouldPause=()=>false}){
 if(!['draft','print'].includes(quality)||!['book','foundation'].includes(scope))throw new Error('Choose a supported production plan.');
 let book=bookId?await api('/api/books/'+bookId):null;
 const announce=(stage,message)=>onProgress({stage,message,book,completedImages:book?.scenes.filter(s=>s.image).length||0,totalImages:sceneCountFor(book||options)});
 const stopped=()=>({book,status:'paused'});
 if(shouldPause())return stopped();
 if(!book){announce('manuscript','Writing the manuscript, scene directions and character details…');book=await api('/api/books','POST',{...options,mode:'ai'});announce('saved','Manuscript saved. Preparing the visual cast…');}
 if(book.mode!=='ai')throw new Error('Automatic illustration starts from an AI manuscript. Review and finish outline drafts in the editor.');
 if(shouldPause())return stopped();
 if(!book.characterSheet){announce('characters','Generating the shared character reference…');book=await api('/api/books/'+book.id+'/characters','POST',{revision:book.revision});announce('saved','Character reference saved.');}
 if(scope==='foundation')return {book,status:'complete'};
 if(shouldPause())return stopped();
 const reference=book.characterSheet.file;
 if(book.scenes.some(s=>s.image&&s.image.reference!==reference))throw new Error('Some existing pages use an earlier character reference. Review or deliberately regenerate those pages before continuing automatic illustration.');
 for(let index=1;index<=book.scenes.length;index++){
  if(shouldPause())return stopped();
  // Re-read persisted work before each billable operation, including after a disconnect.
  book=await api('/api/books/'+book.id);
  if(book.characterSheet?.file!==reference)throw new Error('The character reference changed. Review the book before continuing automatic illustration.');
  const scene=book.scenes.find(s=>s.index===index);if(!scene)throw new Error('The scene list changed. Reopen this book before continuing.');
  if(scene.image)continue;
  if(scene.design?.image?.locked)throw new Error(`Unlock scene ${index} artwork in the page designer before continuing automatic illustration.`);
  announce('illustration',`Illustrating scene ${index} of ${book.scenes.length} from the saved character reference…`);
  book=await api('/api/books/'+book.id+'/illustrate','POST',{revision:book.revision,scene:index,quality});
  announce('saved',`Scene ${index} saved. ${book.scenes.filter(s=>s.image).length} of ${book.scenes.length} illustrations ready to edit.`);
 }
 return {book,status:'complete'};
}
