import * as bookLength from '../public/book-length.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {creationPlan} from '../public/jobs-ui.js';
import {formatFields,readFormatFields,bindFormatFields} from '../public/book-settings.js';

const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
const formSource=source.slice(source.indexOf('const creationDrafts='),source.indexOf('function studio()'));
const line=prefix=>source.split(/\r?\n/).find(value=>value.startsWith(prefix));
const story={id:'tanakh-ruth',title:'Ruth',collection:'tanakh',reference:'Ruth 1–4'};
const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

function fixture({workflow='guided',mode='book',author='',imprint='',storyDirection=''}={}){
 const values={workflow,mode,author,imprint,storyDirection,writingMode:'polished',quality:'draft',requestLimit:'17',title:'Ruth',age:'3-5',style:'Soft watercolor',layout:'facing'},listeners=new Map(),calls=[];
 const formatValues={binding:'paperback',market:'us',width:'8.5',height:'8.5',ink:'premium color',paper:'white',bleed:'false'};
 const cap={value:'17',dataset:{customCap:'false'}},settings={open:true},advanced={open:false},status={textContent:''};
 const form={dataset:{creationStory:story.id},addEventListener:(type,handler)=>listeners.set(type,handler),querySelector:selector=>selector==='[name=requestLimit]'?cap:selector==='.creation-settings'?settings:selector==='.creation-advanced'?advanced:selector.includes('format-')?{value:formatValues[selector.match(/format-([a-z]+)/)?.[1]]}:null,querySelectorAll:()=>[]};
 class FormValues{constructor(target){assert.equal(target,form);}get(name){return values[name]??null;}*[Symbol.iterator](){yield*Object.entries(values);}}
 const context=vm.createContext({...bookLength,health:{durableJobs:true,aiConfigured:true},formatFields,readFormatFields,bindFormatFields,collections:{tanakh:{name:'Tanakh'}},esc:escape,FormData:FormValues,$:selector=>selector==='#generate-form'?form:selector==='#generate-form [name=requestLimit]'?cap:selector==='#generate-status'?status:null,creationPlan,selected:story.id,productionState:{busy:false},view:'library',startAutomaticBook:async input=>calls.push({kind:'job',input}),api:async(url,method,input)=>{calls.push({kind:'book',url,method,input});return {id:'new-fixture-book'};},refreshBooks:async()=>{},openEditor:async()=>{},toast:()=>{},studio:()=>{throw new Error('Unexpected rerender');}});
 vm.runInContext(formSource+';globalThis.ui={creationForm,captureCreationDraft,creationDrafts};syncCreationForm=()=>{};',context);
 for(const type of ['input','change','submit'])vm.runInContext(line(`$('#generate-form').addEventListener('${type}',`),context);
 return {values,form,cap,listeners,calls,ui:context.ui};
}

test('new-book credits are optional, blank and scoped to book settings rather than inferred from an identity',()=>{
 const f=fixture(),html=f.ui.creationForm(story),settings=html.match(/<details class="creation-settings"[^>]*>([\s\S]*?)<\/details>/)[1];
 for(const name of ['author','imprint']){const input=settings.match(new RegExp(`<input name="${name}"[^>]*>`))[0];assert.match(input,/value=""/);assert.match(input,/maxlength="120"/);assert.match(input,/autocomplete="off"/);assert.doesNotMatch(input,/\brequired\b/);}
 assert.match(settings,/Both populate KDP details and can be edited later/);
});

test('actual input/change handlers preserve credits across workflow, layout and per-story form rerenders',()=>{
 const f=fixture({author:'A. "River" & Co',imprint:'Small <Press>'});
 f.listeners.get('input')({target:{name:'author'}});
 f.values.workflow='automatic';f.listeners.get('change')({target:{name:'workflow',value:'automatic'}});
 f.values.layout='overlay';f.listeners.get('change')({target:{name:'layout',value:'overlay'}});
 const html=f.ui.creationForm(story);assert.match(html,/name="author" value="A\. &quot;River&quot; &amp; Co"/);assert.match(html,/name="imprint" value="Small &lt;Press&gt;"/);assert.match(html,/value="automatic" checked/);assert.match(html,/value="overlay" selected/);assert.match(html,/class="creation-settings" open/);
 const other=f.ui.creationForm({...story,id:'another-story'});assert.match(other,/name="author" value=""/);assert.match(other,/name="imprint" value=""/);
});
test('story direction stays with its selected story, escapes markup and is submitted unchanged for generation',async()=>{
 const direction='Warm humor & quiet courage.\n</textarea><script>example</script>',f=fixture({storyDirection:direction});f.listeners.get('input')({target:{name:'storyDirection'}});
 const html=f.ui.creationForm(story);assert.match(html,/name="storyDirection" maxlength="4000"/);assert.ok(html.includes('Warm humor &amp; quiet courage.'));assert.ok(html.includes('&lt;/textarea&gt;&lt;script&gt;example&lt;/script&gt;'));assert.ok(!f.ui.creationForm({...story,id:'another-story'}).includes('quiet courage.'));
 await f.listeners.get('submit')({currentTarget:f.form,preventDefault(){}});assert.equal(f.calls[0].input.options.storyDirection,direction);
});

for(const workflow of ['guided','automatic'])test(`${workflow} submit carries the exact entered credits into production options`,async()=>{
 const f=fixture({workflow,author:'Pen Name',imprint:'Publisher Studio'});await f.listeners.get('submit')({currentTarget:f.form,preventDefault(){}});
 assert.equal(f.calls.length,1);assert.equal(f.calls[0].kind,'job');assert.equal(f.calls[0].input.workflow,workflow);assert.equal(f.calls[0].input.options.author,'Pen Name');assert.equal(f.calls[0].input.options.imprint,'Publisher Studio');
});

test('manual outline sends credits, while legacy forms with missing fields submit optional blanks',async()=>{
 const outline=fixture({mode:'outline',author:'Outline Author',imprint:'Outline Press'});await outline.listeners.get('submit')({currentTarget:outline.form,preventDefault(){}});
 assert.equal(outline.calls[0].kind,'book');assert.equal(outline.calls[0].url,'/api/books');assert.equal(outline.calls[0].input.author,'Outline Author');assert.equal(outline.calls[0].input.imprint,'Outline Press');assert.equal(outline.calls[0].input.mode,'outline');
 const legacy=fixture();delete legacy.values.author;delete legacy.values.imprint;await legacy.listeners.get('submit')({currentTarget:legacy.form,preventDefault(){}});assert.equal(legacy.calls[0].input.options.author,'');assert.equal(legacy.calls[0].input.options.imprint,'');
});
