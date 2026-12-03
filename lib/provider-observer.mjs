// Optional local observation. No Node imports: the shared Worker leaves this unset.
// Admission failures block fetch. Completion recording failures never discard paid content.
let current=null;
export function setProviderObserver(observer){
 if(observer!==null&&(!observer||['before','after','error'].some(key=>typeof observer[key]!=='function')))throw new TypeError('Provider observation requires before, after and error callbacks.');
 const previous=current;current=observer;return ()=>{if(current===observer)current=previous;};
}
export async function beginProviderRequest(event){
 const observer=current;if(!observer)return null;
 return {observer,token:await observer.before({...event})};
}
export async function completeProviderRequest(context,event){
 if(!context)return;
 try{await context.observer.after(context.token,event);}catch{
  try{await context.observer.error(context.token,{status:'uncertain',errorCode:'recording_failed'});}catch{/* Reservation remains started; restart recovery marks it uncertain. */}
 }
}
export async function failProviderRequest(context,event){
 if(!context)return;
 try{await context.observer.error(context.token,event);}catch{/* Never replace the safe provider error with storage internals. */}
}
