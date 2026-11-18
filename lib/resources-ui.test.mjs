import test from 'node:test';
import assert from 'node:assert/strict';
import {createResourceDesk} from '../public/resources-ui.js';
function node(value=''){return {value,innerHTML:'',textContent:'',disabled:false,dataset:{},checked:false};}
function fakeDocument(){
 const ids=new Map(),events=new Map(),dialogs=[];
 const castForm={elements:{name:node(),bookId:node('book-one'),type:node('cast')},querySelector:()=>node()},styleForm={elements:Object.fromEntries(['name','series','voice','artDirection','vocabulary','avoid','font','size','color'].map(k=>[k,node()])),querySelector:()=>node()};
 ids.set('#save-resource-form',castForm);ids.set('#save-style-form',styleForm);
 for(const id of ['#resource-cards','#resource-target','#resource-filter','#refresh-resources','#resource-save-status','#style-save-status'])ids.set(id,node());
 const document={querySelector:s=>ids.get(s)||null,addEventListener:(type,fn)=>events.set(type,fn),body:{append:d=>dialogs.push(d)},createElement:tag=>{
  assert.equal(tag,'dialog');const nodes=new Map();for(const key of ['[data-style-status]','[data-style-typography]','[data-refresh-style]','[data-style-target]','[data-close-style]'])nodes.set(key,node());
  const confirm=node(),body=node();body.querySelector=s=>s==='[data-confirm-style]'&&body.innerHTML.includes('data-confirm-style')?confirm:null;nodes.set('[data-style-preview]',body);
  return {...node(),open:false,querySelector:s=>nodes.get(s)||null,showModal(){this.open=true;},close(){this.open=false;},remove(){},addEventListener(){},nodes,confirm};
 }};return {document,events,dialogs};
}
test('style preview defaults typography off and submits only the displayed revision; a conflict requires refresh',async t=>{
 const prior=globalThis.document,f=fakeDocument();globalThis.document=f.document;t.after(()=>{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;});
 const book={id:'book-one',title:'Fixture book',layout:'overlay',revision:1},guide={id:'style-one',type:'style',name:'House style',guide:{voice:'Warm',vocabulary:'',avoid:'',artDirection:'Watercolor',series:'',typography:{font:'Source Sans 3',size:28,color:'#223344'}}};
 const calls=[],opened=[],messages=[];let saved=structuredClone(book);
 const api=async(url,method='GET',input)=>{calls.push({url,method,input});if(url==='/api/resources')return[guide];if(url==='/api/books/book-one')return structuredClone(saved);if(url.endsWith('/preview-resource'))return {resourceId:guide.id,bookId:book.id,revision:saved.revision,applyTypography:input.applyTypography,houseStyleBefore:'',houseStyleAfter:'Voice: Warm',houseStyleChanged:true,typography:guide.guide.typography,storyTextLayers:12,changedTextLayers:input.applyTypography?12:0,lockedTextLayers:0,missingStoryScenes:[],affectedScenes:input.applyTypography?[1,2,3,4,5,6,7,8,9,10,11,12]:[],canApply:true};if(url.endsWith('/apply-resource')){if(input.revision!==saved.revision)throw new Error('The book changed.');saved={...saved,revision:saved.revision+1};return saved;}throw new Error(url);};
 const desk=createResourceDesk({api,toast:message=>messages.push(message),getBooks:()=>[book],onBooksChanged:async()=>{},openBook:async id=>opened.push(id)});await desk.render(node());const button={dataset:{resourceApply:guide.id}};await f.events.get('click')({target:{closest:()=>button}});
 const d=f.dialogs[0];assert.ok(d.open);assert.equal(calls.find(c=>c.url.endsWith('/preview-resource')).input.applyTypography,false);assert.equal(calls.filter(c=>c.url.endsWith('/apply-resource')).length,0,'opening preview must not mutate');
 d.nodes.get('[data-style-typography]').checked=true;await d.nodes.get('[data-style-typography]').onchange();assert.match(d.nodes.get('[data-style-preview]').innerHTML,/12 of 12 story text layers/);saved.revision=2;await d.confirm.onclick();assert.equal(calls.filter(c=>c.url.endsWith('/apply-resource')).at(-1).input.revision,1);assert.equal(saved.revision,2);assert.equal(d.confirm.disabled,true);assert.match(d.nodes.get('[data-style-status]').textContent,/Refresh the preview/);assert.deepEqual(opened,[]);
 await d.nodes.get('[data-refresh-style]').onclick();await d.confirm.onclick();const last=calls.filter(c=>c.url.endsWith('/apply-resource')).at(-1);assert.equal(last.input.revision,2);assert.equal(last.input.applyTypography,true);assert.equal(saved.revision,3);assert.equal(d.open,false);assert.deepEqual(opened,['book-one']);assert.ok(!calls.some(c=>/generate|rewrite/.test(c.url)));
});
