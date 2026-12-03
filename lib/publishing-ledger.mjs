import {mkdir,readFile,open,rename,unlink,stat} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';

const MICRO=1_000_000,LIMIT=10000;
const states=['started','succeeded','failed','uncertain'];
const errorCodes=new Set(['provider_timeout','provider_connection','api_key_rejected','model_access_denied','provider_limit','provider_unavailable','provider_request_rejected','invalid_response','recording_failed','restart_uncertain','local_not_sent','unknown']);
const fail=(message,status=400,code='LEDGER_ERROR')=>{throw Object.assign(new Error('Publishing ledger: '+message),{status,statusCode:status,code});};
const clone=value=>structuredClone(value);
const secret=value=>/\b(?:sk-(?:proj-|svcacct-)?[a-z0-9_-]{12,}|Bearer\s+[a-z0-9_.-]{16,})/i.test(value);
function text(value,label,max,optional=false){if((value==null||value==='')&&optional)return null;if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value)||secret(value))fail(`Use valid ${label}, without credentials.`);return value.trim();}
function id(value,label,optional=false){const result=text(value,label,120,optional);if(result!==null&&!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$/.test(result))fail(`Invalid ${label}.`);return result;}
function micros(value,label,optional=false){if((value===null||value===undefined||value==='')&&optional)return null;if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>1_000_000)fail(`${label} must be a number from 0 to 1,000,000 USD.`);return Math.round(value*MICRO);}
const dollars=value=>value===null?null:value/MICRO;
function moneyInteger(value){return Number.isSafeInteger(value)&&value>=0;}
function revision(value){if(!Number.isInteger(value)||value<1)fail('A saved revision is invalid.');return value;}

// Usage values are retained exactly when they are nonnegative finite numeric
// provider fields. Strings, arrays and excessively deep payloads are never logged.
export function sanitizeProviderUsage(value){
 if(value==null)return {usage:null,usageComplete:true};
 let count=0,complete=true;
 const walk=(item,depth)=>{
  if(typeof item==='number'&&Number.isFinite(item)&&item>=0)return item;
  if(!item||typeof item!=='object'||Array.isArray(item)||depth>5){complete=false;return undefined;}
  const result={};for(const [key,entry] of Object.entries(item)){
   if(++count>100||!/^[a-z][a-z0-9_]{0,63}$/.test(key)||['__proto__','constructor','prototype'].includes(key)){complete=false;continue;}
   const safe=walk(entry,depth+1);if(safe!==undefined)result[key]=safe;
  }return result;
 };
 const usage=walk(value,0);return {usage:usage&&typeof usage==='object'?usage:null,usageComplete:complete&&Boolean(usage&&typeof usage==='object')};
}
function rate(value){
 if(!value||typeof value!=='object'||!['tokens','request'].includes(value.basis))fail('Choose token rates or a per-request estimate.');
 const result={model:id(value.model,'model'),basis:value.basis};
 if(value.basis==='request')result.perRequestUsd=dollars(micros(value.perRequestUsd,'Per-request estimate'));
 else{result.inputPerMillionUsd=dollars(micros(value.inputPerMillionUsd,'Input token rate'));result.outputPerMillionUsd=dollars(micros(value.outputPerMillionUsd,'Output token rate'));result.cachedInputPerMillionUsd=dollars(micros(value.cachedInputPerMillionUsd,'Cached input token rate',true));}
 return result;
}
export function validateLedgerSettings(input){
 if(!input||typeof input!=='object'||typeof input.capEnabled!=='boolean'||(input.currency&&input.currency!=='USD'))fail('Use USD ledger settings and an explicit cap setting.');
 const cap=micros(input.capUsd,'Authorization cap',true),reservation=micros(input.reservationUsd,'Per-request reservation',true);
 if(input.capEnabled&&(cap===null||cap<=0))fail('An enabled authorization cap needs a positive USD cap.');
 if(!Array.isArray(input.rates??[])||(input.rates||[]).length>20)fail('Use at most 20 model rate entries.');
 const rates=(input.rates||[]).map(rate);if(new Set(rates.map(row=>row.model)).size!==rates.length)fail('Each model may have only one rate entry.');
 return {currency:'USD',capEnabled:input.capEnabled,capUsd:dollars(cap),reservationUsd:dollars(reservation),rates};
}
export function estimateProviderRequest(request){
 const pricing=request.rateSnapshot;if(!pricing)return null;
 if(pricing.basis==='request')return micros(pricing.perRequestUsd,'Per-request estimate');
 const usage=request.usage,input=usage?.input_tokens??usage?.prompt_tokens,output=usage?.output_tokens??usage?.completion_tokens;
 if(!Number.isFinite(input)||!Number.isFinite(output)||input<0||output<0)return null;
 const cached=usage.input_tokens_details?.cached_tokens??usage.prompt_tokens_details?.cached_tokens??0;
 if(!Number.isFinite(cached)||cached<0||cached>input)return null;
 const cachedRate=pricing.cachedInputPerMillionUsd??pricing.inputPerMillionUsd;
 const value=((input-cached)*pricing.inputPerMillionUsd+cached*cachedRate+output*pricing.outputPerMillionUsd);
 return Number.isFinite(value)&&Number.isSafeInteger(Math.round(value))?Math.round(value):null;
}
function metadata(input){
 if(!input||typeof input!=='object')fail('Missing request metadata.');
 if(!['responses','images/generations','images/edits'].includes(input.endpoint))fail('Unsupported provider endpoint.');
 return {model:id(input.model,'model'),operation:id(input.operation,'operation'),endpoint:input.endpoint,
  bookId:id(input.bookId,'book ID',true),jobId:id(input.jobId,'job ID',true),
  size:input.size==null?null:/^\d{2,5}x\d{2,5}$/.test(input.size)?input.size:fail('Invalid image size.'),
  quality:input.quality==null?null:['low','medium','high','auto'].includes(input.quality)?input.quality:fail('Invalid image quality.')};
}
function completion(input){
 if(!input||!['succeeded','failed','uncertain'].includes(input.status))fail('Invalid request result.');
 const usage=sanitizeProviderUsage(input.usage);
 return {status:input.status,httpStatus:Number.isInteger(input.httpStatus)&&input.httpStatus>=100&&input.httpStatus<=599?input.httpStatus:null,
  providerStatus:['completed','failed','incomplete','cancelled','queued','in_progress'].includes(input.providerStatus)?input.providerStatus:null,
  providerId:typeof input.providerId==='string'&&/^[a-zA-Z][a-zA-Z0-9_-]{1,119}$/.test(input.providerId)&&!secret(input.providerId)?input.providerId:null,
  errorCode:input.errorCode?(errorCodes.has(input.errorCode)?input.errorCode:'unknown'):null,...usage};
}
function entryFields(input){
 if(!input||!['expense','revenue'].includes(input.type))fail('Choose expense or revenue.');
 const amount=micros(input.amountUsd,'Actual amount');if(amount<=0)fail('An actual entry needs a positive amount.');
 const date=text(input.date,'date',10),parsed=new Date(date+'T00:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(parsed.getTime())||parsed.toISOString().slice(0,10)!==date)fail('Use a valid calendar date.');
 return {type:input.type,amountMicros:amount,date,bookId:id(input.bookId,'book ID',true),category:text(input.category,'category',100),note:text(input.note,'entry note',1000,true),recordedBy:text(input.recordedBy,'recorded by',120),requestId:id(input.requestId,'request ID',true)};
}
function requestView(row){return {...clone(row),reservationUsd:dollars(row.reservationMicros),estimatedUsd:dollars(row.estimateMicros)};}
export function summarizeLedger(state,{bookId=null}={}){
 const filtered=bookId!==null?id(bookId,'book filter'):null,requests=state.requests.filter(row=>!filtered||row.bookId===filtered),entries=state.entries.filter(row=>!filtered||row.bookId===filtered);
 const revenue=entries.filter(row=>row.type==='revenue').reduce((sum,row)=>sum+row.amountMicros,0),expenses=entries.filter(row=>row.type==='expense').reduce((sum,row)=>sum+row.amountMicros,0);
 const committed=state.requests.reduce((sum,row)=>sum+(row.reservationReleased?0:row.reservationMicros),0),cap=micros(state.settings.capUsd,'Authorization cap',true),estimates=requests.filter(row=>row.estimateMicros!==null);
 return {version:1,revision:state.revision,settingsRevision:state.settingsRevision,settings:clone(state.settings),bookId:filtered,
  totals:{revenueUsd:dollars(revenue),expensesUsd:dollars(expenses),actualNetUsd:dollars(revenue-expenses),estimatedProviderUsd:dollars(estimates.reduce((sum,row)=>sum+row.estimateMicros,0)),requestsWithEstimate:estimates.length,requestsWithoutEstimate:requests.length-estimates.length,requestCount:requests.length,statuses:Object.fromEntries(states.map(status=>[status,requests.filter(row=>row.status===status).length]))},
  budget:{enabled:state.settings.capEnabled,capUsd:state.settings.capUsd,committedUsd:dollars(committed),remainingUsd:cap===null?null:dollars(Math.max(0,cap-committed)),unreservedRequests:state.requests.filter(row=>!row.capApplied).length,scope:'All books; only requests admitted while the local cap is enabled.'},
  requests:requests.map(requestView).reverse(),entries:entries.map(row=>({...clone(row),amountUsd:dollars(row.amountMicros)})).reverse(),
  notice:'User-entered rates produce estimates, not provider billing. Recorded actual expenses and revenue are separate and are never combined with estimates. The conservative authorization cap is local request admission, not an OpenAI billing limit.'};
}
const csvCell=value=>{let result=String(value??'');if(/^[\s]*[=+\-@]/.test(result)||/^[\t\r\n]/.test(result))result="'"+result;return '"'+result.replaceAll('"','""')+'"';};
export function ledgerCSV(snapshot){
 const rows=[['Record type','ID','Date','Book ID','Job ID','Operation / category','Model','Status','Actual USD','Estimated USD','Reserved USD','Reservation released','Note','Provider usage JSON']];
 for(const row of snapshot.requests)rows.push(['provider_request',row.id,row.startedAt,row.bookId,row.jobId,row.operation,row.model,row.status,'',row.estimatedUsd,row.reservationUsd,row.reservationReleased?'yes':'no',row.errorCode||'',row.usage?JSON.stringify(row.usage):'']);
 for(const row of snapshot.entries)rows.push([row.type,row.id,row.date,row.bookId,'',row.category,'','manual actual',row.amountUsd,'','','',row.note||'','']);
 return '\uFEFF'+rows.map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}

function initial(){return {version:1,revision:1,settingsRevision:1,settings:validateLedgerSettings({capEnabled:false,capUsd:null,reservationUsd:null,rates:[]}),requests:[],entries:[]};}
function validateStored(value){
 if(!value||value.version!==1||!Array.isArray(value.requests)||!Array.isArray(value.entries)||value.requests.length>LIMIT||value.entries.length>LIMIT)fail('The saved register is invalid; no requests may be admitted.',503);
 revision(value.revision);revision(value.settingsRevision);validateLedgerSettings(value.settings);
 const ids=new Set();for(const row of value.requests){
  id(row.id,'request ID');metadata(row);revision(row.revision);if(ids.has(row.id)||!states.includes(row.status)||!moneyInteger(row.reservationMicros)||(row.estimateMicros!==null&&!moneyInteger(row.estimateMicros))||typeof row.reservationReleased!=='boolean'||typeof row.capApplied!=='boolean'||!Array.isArray(row.reconciliations)||row.reconciliations.length>100)fail('A saved request record is invalid.',503);
  if(row.rateSnapshot)rate(row.rateSnapshot);const safe=sanitizeProviderUsage(row.usage);if(!safe.usageComplete||JSON.stringify(safe.usage)!==JSON.stringify(row.usage))fail('A saved usage record is invalid.',503);ids.add(row.id);
 }
 const entryIds=new Set();for(const row of value.entries){id(row.id,'entry ID');if(entryIds.has(row.id)||!moneyInteger(row.amountMicros))fail('A saved actual entry is invalid.',503);entryFields({...row,amountUsd:dollars(row.amountMicros)});entryIds.add(row.id);}
 return value;
}
export async function openPublishingLedger({directory,now=()=>new Date().toISOString()}={}){
 if(typeof directory!=='string'||!directory)fail('A local data directory is required.');
 const folder=resolve(directory),file=join(folder,'publishing-ledger.json');await mkdir(folder,{recursive:true});
 const persist=async value=>{
  const serialized=JSON.stringify(value);if(Buffer.byteLength(serialized)>25*1024*1024)fail('The local register has reached its storage limit.',503,'STORAGE_ERROR');
  const temp=join(folder,'.ledger-'+randomUUID()+'.tmp');let handle;
  try{handle=await open(temp,'wx',0o600);await handle.writeFile(serialized,'utf8');await handle.sync();await handle.close();handle=null;await rename(temp,file);}
  catch{try{await handle?.close();}catch{}try{await unlink(temp);}catch{}fail('The register could not be saved. No new provider request was authorized.',503,'STORAGE_ERROR');}
 };
 let state;
 try{const info=await stat(file);if(info.size>25*1024*1024)fail('The saved register is too large.',503);state=validateStored(JSON.parse(await readFile(file,'utf8')));}
 catch(error){if(error.code==='ENOENT'){state=initial();await persist(state);}else if(error.status)throw error;else fail('The saved register cannot be read. Restore it before generating.',503);}
 const recovered=state.requests.filter(row=>row.status==='started');if(recovered.length){state=clone(state);for(const row of state.requests)if(row.status==='started'){row.status='uncertain';row.errorCode='restart_uncertain';row.finishedAt=now();row.revision++;}state.revision++;await persist(state);}
 let queue=Promise.resolve();
 const serialize=task=>{const result=queue.then(task);queue=result.catch(()=>{});return result;};
 const mutate=task=>serialize(async()=>{const draft=clone(state),result=task(draft);if(result?.unchanged)return clone(result.value);draft.revision++;await persist(draft);state=draft;return clone(result);});
 return {
  snapshot:filter=>serialize(()=>summarizeLedger(state,filter)),
  csv:filter=>serialize(()=>ledgerCSV(summarizeLedger(state,filter))),
  updateSettings:input=>mutate(draft=>{
   if(input.expectedRevision!==draft.settingsRevision)fail('Settings changed. Refresh before saving.',409);
   const settings=validateLedgerSettings(input),committed=draft.requests.reduce((sum,row)=>sum+(row.reservationReleased?0:row.reservationMicros),0);
   if(settings.capEnabled&&micros(settings.capUsd,'Authorization cap')<committed)fail('The cap cannot be below already committed reservations. Reconcile requests or raise the cap.');
   draft.settings=settings;draft.settingsRevision++;return {settings:clone(settings),settingsRevision:draft.settingsRevision};
  }),
  startRequest:input=>mutate(draft=>{
   if(draft.requests.length>=LIMIT)fail('The register has reached 10,000 requests. No further provider request was authorized.',503,'STORAGE_ERROR');
   const fields=metadata(input),enabled=draft.settings.capEnabled,reservation=enabled?micros(input.reservationUsd??draft.settings.reservationUsd,'Per-request reservation',true):0;
   if(enabled&&(reservation===null||reservation<=0))fail('Set a positive conservative per-request reservation before making a provider request. Its amount is currently unknown.',409,'UNKNOWN_RESERVATION');
   const committed=draft.requests.reduce((sum,row)=>sum+(row.reservationReleased?0:row.reservationMicros),0);
   if(enabled&&committed+reservation>micros(draft.settings.capUsd,'Authorization cap'))fail('The conservative authorization cap cannot admit this request. Review reservations or change the cap.',409,'AUTHORIZATION_CAP');
   const row={id:randomUUID(),revision:1,...fields,startedAt:now(),finishedAt:null,status:'started',httpStatus:null,providerStatus:null,providerId:null,errorCode:null,usage:null,usageComplete:true,rateSnapshot:clone(draft.settings.rates.find(item=>item.model===fields.model)||null),estimateMicros:null,capApplied:enabled,reservationMicros:reservation,reservationReleased:false,reconciliations:[]};
   draft.requests.push(row);return requestView(row);
  }),
  finishRequest:(requestId,input)=>mutate(draft=>{
   const row=draft.requests.find(item=>item.id===id(requestId,'request ID'));if(!row)fail('Request not found.',404);
   const result=completion(input),same=Object.keys(result).every(key=>JSON.stringify(row[key])===JSON.stringify(result[key]));
   if(row.status!=='started'){if(same)return {unchanged:true,value:requestView(row)};fail('This request already has a result. Reconcile it explicitly instead of replacing its evidence.',409);}
   Object.assign(row,result,{finishedAt:now()});row.estimateMicros=estimateProviderRequest(row);
   const combined=draft.requests.reduce((sum,item)=>sum+(item.estimateMicros??0),0);if(!Number.isSafeInteger(combined))row.estimateMicros=null;
   row.revision++;return requestView(row);
  }),
  addEntry:input=>mutate(draft=>{
   const entryId=id(input.idempotencyKey,'entry key'),fields=entryFields(input),existing=draft.entries.find(item=>item.id===entryId);
   if(existing){if(Object.keys(fields).every(key=>existing[key]===fields[key]))return {unchanged:true,value:{...existing,amountUsd:dollars(existing.amountMicros)}};fail('This entry key was already used for different details.',409);}
   if(draft.entries.length>=LIMIT)fail('The register has reached 10,000 actual entries.');
   if(!Number.isSafeInteger(draft.entries.reduce((sum,row)=>sum+row.amountMicros,0)+fields.amountMicros))fail('The total actual amount exceeds the register’s precise arithmetic limit.');
   if(fields.requestId&&!draft.requests.some(row=>row.id===fields.requestId&&row.bookId===fields.bookId))fail('The associated request and book do not match.');
   const row={id:entryId,...fields,recordedAt:now()};draft.entries.push(row);return {...row,amountUsd:dollars(row.amountMicros)};
  }),
  reconcileRequest:(requestId,input)=>mutate(draft=>{
   const row=draft.requests.find(item=>item.id===id(requestId,'request ID'));if(!row)fail('Request not found.',404);
   const recordId=id(input.idempotencyKey,'reconciliation key'),fields={outcome:input.outcome,releaseReservation:input.releaseReservation,note:text(input.note,'reconciliation evidence',1000),recordedBy:text(input.recordedBy,'recorded by',120)};
   if(!['succeeded','failed','uncertain'].includes(fields.outcome)||typeof fields.releaseReservation!=='boolean')fail('Choose an explicit reconciled outcome and reservation decision.');
   const previous=row.reconciliations.find(item=>item.id===recordId);if(previous){if(Object.keys(fields).every(key=>previous[key]===fields[key]))return {unchanged:true,value:requestView(row)};fail('This reconciliation key was already used.',409);}
   if(row.status==='started')fail('Wait for the active request to finish before reconciling it.',409);
   if(input.expectedRevision!==row.revision)fail('The request changed. Refresh before reconciling.',409);
   if(row.reconciliations.length>=100)fail('This request has reached its reconciliation limit.');
   if(row.reservationReleased&&!fields.releaseReservation)fail('A released authorization cannot be silently reinstated.');
   row.reconciliations.push({id:recordId,...fields,at:now(),previousStatus:row.status,previousReservationReleased:row.reservationReleased});
   row.status=fields.outcome;row.reservationReleased=fields.releaseReservation;row.revision++;return requestView(row);
  })
 };
}
