import {writingInsights} from '../public/editor-review.js';
import {createDraftProtection,chooseDraftRecovery,editableDraft} from '../public/draft-recovery.js';
import {compareBookDependencies} from '../public/change-tracking.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
import {makeBook,options} from './core.mjs';
import {physicalPages as sharedPhysicalPages} from '../public/page-model.js';
import {pageGeometry} from '../public/book-format.js';
import {pageSequence,pageDesign,applyPageOperation,emptyPageDesign} from '../public/page-sequence.js';
import * as layers from '../public/layer-selection.js';
import {layoutChoices,planLayoutChange,applyLayoutPreset} from '../public/layout-presets.js';
import {applyReferenceStyle} from '../public/reference-styles.js';

const source=(await readFile(new URL('../public/editor.js',import.meta.url),'utf8')).replace(/^import .*;\r?\n/gm,'').replaceAll('export async function ','async function ');
function harness(){
 const nodes=new Map(),listeners=new Map();
 const node=selector=>{
  if(!nodes.has(selector))nodes.set(selector,{dataset:{},innerHTML:'',textContent:'',value:'',disabled:false,open:true,clientWidth:1000,style:{},classList:{add(){},remove(){},toggle(){}},setAttribute(){},removeAttribute(){},focus(){},close(){this.open=false;},querySelectorAll:()=>[],contains:()=>true,addEventListener(){},removeEventListener(){},insertAdjacentHTML(_,html){this.innerHTML+=html;},remove(){},scrollIntoView(){}});
  return nodes.get(selector);
 };
 const document={querySelector:node,activeElement:null,addEventListener:(type,fn)=>listeners.set(type,fn)};
 const context=vm.createContext({writingInsights,createDraftProtection,chooseDraftRecovery,compareBookDependencies,document,window:{addEventListener(){},removeEventListener(){}},crypto,structuredClone,setTimeout,console,HTMLElement:class{},innerWidth:1400,innerHeight:900,sharedPhysicalPages,pageGeometry,pageSequence,pageDesign,applyPageOperation,emptyPageDesign,...layers,layoutChoices,planLayoutChange,applyLayoutPreset,creationReviewMarkup:()=>'',mountArtDirection:()=>()=>{},mountContinuity:()=>()=>{}});
 vm.runInContext(source+`
 render=()=>{};renderSuggestionReview=()=>{};paintReaderCanvas=()=>{};paintReaderInspector=()=>{};
 globalThis.t={
  setup(book,fn=async()=>{}){B=book;draftProtection?.stop();draftProtection=null;savedBaseline=clone(book);draftState={state:'idle'};suggestionDraft=null;api=fn;toast=()=>{};onChange=async()=>{};customPageId=null;sceneIndex=0;side='text';selected='story';selectedIds=[];selectionPage='';dirty=false;busy=false;saving=null;undo=[];redo=[];tab='design';readerEditMode=false;readerSelectionPage=0;readerSelected=4;readerAnchor=4;readerMode='spread';},
  protect(store){draftProtection=createDraftProtection({book:B,getBook:()=>B,isDirty:()=>dirty,store,setTimer:()=>0,clearTimer:()=>{},onStatus:state=>{draftState=state;paintDraftStatus();}});return draftProtection;},
  propose(value){suggestionDraft={target:'sceneText',scene:0,before:B.scenes[0].text,value};},
  state(){return {B,customPageId,sceneIndex,side,selected,dirty,undo,redo};},
  reader(){tab='reader';readerEditMode=true;readerSelected=1;readerAnchor=0;},
  activatePhysicalPage,activePage,activeGeometry,design,scene,renderDesign,paintBaseCanvas,readerPage,editReaderPage,navigatePage,change,inputDraft,click,save,history,selectReaderLayer,commitReaderText,readerSelectionValid,snapshotBookDesign,acceptBookDesign,restoreSnapshot,moveSelection,setSelection,selectionIds,removeSelected
 };`,context);
 const book=makeBook(options({storyId:'tanakh-ruth',age:'3-5',style:'Soft watercolor',mode:'outline',layout:'facing'}));
 book.scenes.forEach((scene,index)=>scene.image={file:`${index}.png`,url:`/assets/${index}.png`,width:2560,height:2560});
 context.t.setup(book);return {t:context.t,node,book,document};
}
async function action(t,name){await t.click({target:{closest:()=>({dataset:{action:name}})}});}

test('supplementary page uses the existing layer editor and undo preserves manuscript and current revision',async()=>{
 const {t,node,book}=harness(),original=structuredClone(book.scenes);
 t.editReaderPage(1);assert.equal(t.state().customPageId,'title');t.renderDesign();
 assert.match(node('#editor-tab').innerHTML,/physical-page-select/);assert.match(node('#editor-tab').innerHTML,/Place existing illustration/);assert.doesNotMatch(node('#editor-tab').innerHTML,/Generate this illustration/);
 const layer=t.design().layers[0],before=layer.text;t.setSelection([layer.id],layer.id);
 t.change({target:{dataset:{prop:'text'},type:'textarea',value:'Independently designed front matter'}});
 assert.equal(t.design().layers[0].text,'Independently designed front matter');assert.deepEqual(t.state().B.scenes,original);
 t.state().B.revision=99;await action(t,'undo');assert.equal(t.design().layers[0].text,before);assert.equal(t.state().B.revision,99);
 await action(t,'redo');assert.equal(t.design().layers[0].text,'Independently designed front matter');assert.equal(t.state().B.revision,99);
});

test('physical navigation follows custom order; removing a leaf does not retarget saved scene data',()=>{
 const {t,book}=harness();let b=applyPageOperation(book,{type:'move',id:'scene-4-art',to:0});
 b=applyPageOperation(b,{type:'add',kind:'blank',afterId:'scene-4-art'},{idFactory:()=> 'blank-between'});t.setup(b);
 t.editReaderPage(1);assert.equal(t.state().sceneIndex,3);assert.equal(t.state().customPageId,null);
 t.navigatePage(1);assert.equal(t.activePage().id,'blank-between');assert.equal(t.state().customPageId,'blank-between');assert.equal(t.design().layers.length,0);
 t.navigatePage(1);assert.equal(t.activePage().id,'title');assert.equal(t.state().customPageId,'title');
 assert.equal(t.state().B.scenes.length,12);assert.equal(t.state().B.scenes[3].image.file,'3.png');
});

test('spread editing custom text and image changes only independent design, retaining selection',()=>{
 const {t,book}=harness();const b=applyPageOperation(book,{type:'add',kind:'composed',imageScene:2,text:'Custom text.',afterId:'title'},{idFactory:()=> 'custom-spread'});t.setup(b);t.reader();
 const custom=sharedPhysicalPages(b)[1],id=custom.layers[0].id;
 assert.equal(t.selectReaderLayer(2,id),true);t.commitReaderText({dataset:{readerPage:'2',readerLayer:id},value:'Changed in the spread.'});
 assert.equal(t.design().layers[0].text,'Changed in the spread.');assert.equal(t.state().B.scenes[1].text,book.scenes[1].text);
 t.selectReaderLayer(2,'image',{shiftKey:true});assert.equal(t.selectionIds().length,2);
 const imageX=t.design().image.x;t.moveSelection(12,5);assert.equal(t.design().image.x,imageX+12);assert.equal(t.state().B.scenes[1].design.image.x,book.scenes[1].design.image.x);
});

test('portrait canvas, reader and binding safe guides use actual trim geometry',()=>{
 const {t,node,book}=harness();book.format={...book.format,trim:[6,9],bleed:true};t.setup(book);t.editReaderPage(1);t.paintBaseCanvas();
 assert.match(node('#page-viewport').innerHTML,/width:432px;height:648px/);assert.match(node('#page-viewport').innerHTML,/left:27px;top:18px;width:387px;height:612px/);
 const page=sharedPhysicalPages(t.state().B)[0],html=t.readerPage(page,1,.5);
 assert.match(html,/width:216px;height:324px/);assert.match(html,/width:432px;height:648px/);
});

test('save serializes format and custom page sequence without sending a synthetic scene',async()=>{
 const {t,book}=harness();let payload;t.setup(book,async(_url,_method,input)=>{payload=input;return {...structuredClone(t.state().B),revision:2};});
 t.editReaderPage(1);t.design().layers[0].x=100;await t.save();
 assert.equal(payload.pageSequence[0].id,'title');assert.equal(payload.pageSequence[0].design.layers[0].x,100);assert.equal(payload.scenes.length,12);assert.deepEqual(Array.from(payload.format.trim),[8.5,8.5]);
 assert.equal(t.state().B.revision,2);assert.equal(t.state().dirty,false);
});

test('format/page operation undo restores designs without rolling back asset revisions',async()=>{
 const {t,book}=harness(),next=applyPageOperation(book,{type:'add',kind:'text'},{idFactory:()=> 'new-text'});next.format.trim=[6,9];
 t.acceptBookDesign(next);t.state().B.scenes[0].image={file:'new-asset.png'};t.state().B.revision=8;
 await action(t,'undo');assert.deepEqual(Array.from(t.state().B.format.trim),[8.5,8.5]);assert.equal(t.state().B.pageSequence,undefined);assert.equal(t.state().B.scenes[0].image.file,'new-asset.png');assert.equal(t.state().B.revision,8);
});

test('input events commit custom text and geometry before blur and save',async()=>{
 const {t,book}=harness();let payload;t.setup(book,async(_url,_method,input)=>{payload=input;return {...structuredClone(t.state().B),revision:2};});
 t.editReaderPage(1);t.setSelection([t.design().layers[0].id],t.design().layers[0].id);
 const prose={dataset:{prop:'text'},type:'textarea',value:'Typed and saved without blurring.'};t.inputDraft({target:prose});
 t.inputDraft({target:{dataset:{prop:'x'},type:'number',value:'50'}});t.inputDraft({target:{dataset:{prop:'y'},type:'number',value:'120'}});await t.save();
 const layer=payload.pageSequence[0].design.layers[0];assert.equal(layer.text,prose.value);assert.equal(layer.x,50);assert.equal(layer.y,120);
});

test('reference style keeps rounded editable captions and undo restores its metadata while retaining saved assets',async()=>{
 const {t,node,book}=harness(),next=applyReferenceStyle(book,'playground-picturebook');
 t.acceptBookDesign(next);t.state().B.styleReference={file:'saved-style-reference.png'};t.state().B.revision=12;
 t.editReaderPage(4);t.paintBaseCanvas();assert.match(node('#page-viewport').innerHTML,/border-radius:12.75px/);
 const html=t.readerPage(sharedPhysicalPages(t.state().B)[3],4,.5);assert.match(html,/border-radius:12.75px/);
 await action(t,'undo');assert.equal(t.state().B.referenceStyle,undefined);assert.equal(t.state().B.layout,'facing');assert.equal(t.state().B.styleReference.file,'saved-style-reference.png');assert.equal(t.state().B.revision,12);
 await action(t,'redo');assert.equal(t.state().B.referenceStyle.id,'playground-picturebook');assert.equal(t.state().B.referenceStyle.showPageNumbers,false);
});

function draftStore(){const rows=new Map(),acknowledgments=new Map();return {rows,acknowledgments,async listAcknowledgments(id){return [...acknowledgments.values()].filter(row=>row.bookId===id);},async acknowledge(receipt){const key=JSON.stringify([receipt.id,receipt.token]);if(!acknowledgments.has(key))acknowledgments.set(key,structuredClone(receipt));},async list(bookId){return [...rows.values()].filter(row=>row.bookId===bookId);},async put(row){rows.set(row.id,structuredClone(row));},async removeIf(id,token){if(rows.get(id)?.token!==token)return false;rows.delete(id);return true;}};}

test('local Close protects typed manuscript, publishing details, cover and dragged page without committing a server revision',async()=>{
 const {t,book,node}=harness(),store=draftStore();let calls=0;t.setup(book,async()=>{calls++;});const controller=t.protect(store);
 t.inputDraft({target:{dataset:{manuscript:'0'},value:'Words awaiting the publisher.'}});
 t.inputDraft({target:{dataset:{meta:'author'},value:'Local author',matches:()=>true}});
 t.state().B.coverDesign={position:'local-cover'};t.state().B.scenes[0].design.image.x=127;
 await action(t,'close');assert.equal(calls,0);assert.equal(node('#book-dialog').open,false);assert.equal(store.rows.size,1);
 const row=[...store.rows.values()][0];assert.equal(row.baseRevision,book.revision);assert.equal(row.draft.manuscript.scenes[0].text,'Words awaiting the publisher.');assert.equal(row.draft.details.metadata.author,'Local author');assert.equal(row.draft.edition.coverDesign.position,'local-cover');assert.equal(row.draft.edition.designs[0].image.x,127);controller.stop();
});

test('manual Save clears only its protected local draft after the server accepts it',async()=>{
 const {t,book}=harness(),store=draftStore();let calls=0;t.setup(book,async()=>{calls++;return {...structuredClone(t.state().B),revision:10};});const controller=t.protect(store);
 t.inputDraft({target:{dataset:{manuscript:'0'},value:'Manual save commits this.'}});await controller.flush();assert.equal(store.rows.size,1);await t.save();assert.equal(calls,1);assert.equal(store.rows.size,0);assert.equal(t.state().B.revision,10);assert.equal(t.state().dirty,false);controller.stop();
});

test('failed Save retains recoverable content and storage failure prevents local Close',async()=>{
 const {t,book,node}=harness(),store=draftStore();t.setup(book,async()=>{throw new Error('Revision conflict');});const controller=t.protect(store);
 t.inputDraft({target:{dataset:{manuscript:'0'},value:'Keep this even when Save fails.'}});await assert.rejects(t.save(),/Revision conflict/);assert.equal(t.state().dirty,true);assert.equal(store.rows.size,1);controller.stop();
 t.setup(structuredClone(book));const unavailable=t.protect({...store,async put(){throw new Error('Quota');}});t.inputDraft({target:{dataset:{manuscript:'0'},value:'Unprotected memory must stay open.'}});await action(t,'close');assert.equal(node('#book-dialog').open,true);assert.equal(unavailable.status.state,'unavailable');unavailable.stop();
});

test('unaccepted AI proposal is excluded from protection while accepted editor content stays recoverable',async()=>{
 const {t,book}=harness(),store=draftStore();t.setup(book);const controller=t.protect(store);t.inputDraft({target:{dataset:{manuscript:'0'},value:'Accepted local prose.'}});t.propose('Unapproved generated prose');t.inputDraft({target:{dataset:{suggestionDraft:''},value:'Still unapproved'}});await controller.flush();assert.equal([...store.rows.values()][0].draft.manuscript.scenes[0].text,'Accepted local prose.');assert.doesNotMatch(JSON.stringify([...store.rows.values()][0]),/unapproved|Unapproved/);controller.stop();
});


test('editor acknowledges a recovered source only after its PATCH succeeds, retaining source and retrying after failure',async()=>{
 const {t,book}=harness(),base=structuredClone(book),store=draftStore();let succeed=false;t.setup(book,async()=>{if(!succeed)throw new Error('Server save failed');return {...structuredClone(t.state().B),revision:2};});const controller=t.protect(store);
 t.inputDraft({target:{dataset:{manuscript:'0'},value:'Recovered content approved by Save.'}});const source={version:1,id:base.id+':older-session',token:'older-exact-token',bookId:base.id,baseRevision:base.revision,base:editableDraft(base),draft:editableDraft(t.state().B),savedAt:new Date().toISOString()};await store.put(source);controller.stageRecovery(source);await assert.rejects(t.save(),/Server save failed/);assert.equal(store.acknowledgments.size,0);assert.equal(store.rows.has(source.id),true);
 succeed=true;await t.save();assert.equal(store.acknowledgments.size,1);assert.equal([...store.acknowledgments.values()][0].token,source.token);assert.equal([...store.acknowledgments.values()][0].committedRevision,2);assert.equal(store.rows.has(source.id),true);assert.equal(t.state().dirty,false);controller.stop();
});
