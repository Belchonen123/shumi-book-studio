import * as bookLength from '../public/book-length.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {creationPlan} from '../public/jobs-ui.js';
import {formatFields,readFormatFields,bindFormatFields} from '../public/book-settings.js';

const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
const formSource=source.slice(source.indexOf('const creationDrafts='),source.indexOf('function studio()'));
function ui(health){const context=vm.createContext({...bookLength,health,formatFields,readFormatFields,bindFormatFields,collections:{tanakh:{name:'Tanakh collection'}},esc:value=>String(value).replaceAll('"','&quot;')});vm.runInContext(formSource+';globalThis.inspect={creationForm,creationDrafts};',context);return context.inspect;}

test('actual creation form defaults to guided locally, keeps advanced settings tucked away and preserves per-story brief',()=>{
 const t=ui({durableJobs:true,aiConfigured:true}),story={id:'tanakh-ruth',title:'Ruth',collection:'tanakh',reference:'Ruth 1–4'};
 const html=t.creationForm(story);assert.match(html,/name="workflow" value="guided" checked/);assert.match(html,/name="workflow" value="automatic" >/);assert.match(html,/class="creation-settings" >/);assert.match(html,/class="creation-advanced" >/);assert.match(html,/value="17" data-custom-cap="false"/);assert.match(html,/value="polished" selected/);assert.match(html,/Planning outline · no AI calls/);
 t.creationDrafts.set(story.id,{title:'A title I typed',workflow:'guided',mode:'foundation',requestLimit:'2',settingsOpen:true,advancedOpen:true});const edited=t.creationForm(story);assert.match(edited,/value="A title I typed"/);assert.match(edited,/value="foundation" selected/);assert.match(edited,/value="2" data-custom-cap/);assert.match(edited,/class="creation-settings" open/);
 const other=t.creationForm({...story,id:'another-story',title:'Another title'});assert.ok(!other.includes('A title I typed'));
});

test('actual hosted creation form does not offer unsupported approval checkpoints',()=>{
 const html=ui({durableJobs:false,aiConfigured:true}).creationForm({id:'tanakh-ruth',title:'Ruth',collection:'tanakh',reference:'Ruth 1–4'});
 assert.match(html,/name="workflow" value="guided"  disabled/);assert.match(html,/name="workflow" value="automatic" checked/);assert.ok(!html.includes('name="requestLimit"'));assert.match(html,/available in the local studio/);
});

test('clicking the actual creation submit button survives document routing and submits the guided plan',async()=>{
 const story={id:'tanakh-ruth',title:'Ruth',collection:'tanakh',reference:'Ruth 1–4'},health={durableJobs:true,aiConfigured:true};
 const html=ui(health).creationForm(story),opening=html.match(/^<form\s+([^>]+)>/)[1],attributes=Object.fromEntries([...opening.matchAll(/([\w-]+)="([^"]*)"/g)].map(match=>[match[1],match[2]]));
 const listeners=new Map(),documentListeners=new Map(),calls=[];let reRendered=false;
 const formatValues={binding:'paperback',market:'us',width:'6',height:'9',ink:'premium color',paper:'white',bleed:'true'};
 const form={attributes,dataset:Object.fromEntries(Object.entries(attributes).filter(([name])=>name.startsWith('data-')).map(([name,value])=>[name.slice(5).replace(/-([a-z])/g,(_,letter)=>letter.toUpperCase()),value])),addEventListener:(type,fn)=>listeners.set(type,fn),hasAttribute:name=>Object.hasOwn(attributes,name),querySelector:selector=>({value:formatValues[selector.match(/format-([a-z]+)/)?.[1]]})};
 const button={closest(selector){return selector.split(',').some(part=>form.hasAttribute(part.slice(1,-1)))?form:null;}};
 const values={workflow:'guided',mode:'book',writingMode:'polished',quality:'draft',requestLimit:'17',title:'Ruth',age:'3-5',style:'Soft watercolor',layout:'facing'};
 class FormValues{constructor(target){assert.equal(target,form);}get(name){return values[name]??null;}}
 const context=vm.createContext({...bookLength,document:{addEventListener:(type,fn)=>documentListeners.set(type,fn)},$:selector=>{assert.equal(selector,'#generate-form');return form;},formatFields,readFormatFields,bindFormatFields,productionState:{busy:false},FormData:FormValues,selected:story.id,health,creationPlan,captureCreationDraft:()=>{},startAutomaticBook:async input=>calls.push(input),studio:()=>reRendered=true,toast:message=>{throw new Error(message);}});
 const router=source.split(/\r?\n/).find(line=>line.startsWith("document.addEventListener('click',async e=>"));
 const submit=source.split(/\r?\n/).find(line=>line.startsWith("$('#generate-form').addEventListener('submit',async e=>"));
 vm.runInContext(router+'\n'+submit,context);
 await documentListeners.get('click')({target:button});
 if(!reRendered)await listeners.get('submit')({currentTarget:form,preventDefault(){}});
 assert.equal(reRendered,false,'A click inside the creation form must not be routed as a catalogue story click.');
 assert.equal(calls.length,1);assert.equal(calls[0].workflow,'guided');assert.equal(calls[0].writingMode,'polished');assert.equal(calls[0].requestLimit,17);assert.equal(calls[0].options.storyId,story.id);assert.deepEqual(calls[0].options.format.trim,[6,9]);assert.equal(calls[0].options.format.bleed,true);
});
test('invalid format on creation is explained before any paid job or outline starts',async()=>{
 let submit;const notices=[],calls=[],values={binding:'paperback',market:'us',width:'0',height:'9',ink:'premium color',paper:'white',bleed:'false'};
 const form={addEventListener(type,handler){if(type==='submit')submit=handler;},querySelector:selector=>({value:values[selector.match(/format-([a-z]+)/)?.[1]]})};
 const context=vm.createContext({...bookLength,$:()=>form,productionState:{busy:false},FormData:class{get(){return null;}},selected:'tanakh-ruth',readFormatFields,creationPlan,health:{durableJobs:true},toast:(message,error)=>notices.push({message,error}),captureCreationDraft:()=>calls.push('capture'),startAutomaticBook:()=>calls.push('job'),api:()=>calls.push('outline')});
 vm.runInContext(source.split(/\r?\n/).find(line=>line.startsWith("$('#generate-form').addEventListener('submit',")),context);await submit({currentTarget:form,preventDefault(){}});
 assert.equal(notices.length,1);assert.match(notices[0].message,/trim width and height/);assert.equal(notices[0].error,true);assert.deepEqual(calls,[]);
});
