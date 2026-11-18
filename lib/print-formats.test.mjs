import test from 'node:test';
import assert from 'node:assert/strict';
import {printFormatSchema,formatPresets,planPrintFormat} from '../public/print-formats.js';
import {formatPlanResults,formatComparisonRows,renderFormatPlanner} from '../public/format-planner.js';

test('catalogue covers the two official paperback tables and five fixed hardcover trims',()=>{
 assert.equal(formatPresets('us').length,16);assert.equal(formatPresets('jp').length,12);assert.equal(formatPresets('us','hardcover').length,5);
 for(const market of ['us','jp']){const sizes=formatPresets(market);assert.equal(new Set(sizes.map(p=>p.id)).size,sizes.length);for(const preset of sizes)assert.equal(planPrintFormat({market,trim:preset.trim,pages:32}).status,'compatible',preset.id);}
 assert.ok(formatPresets('us').some(p=>p.id==='8.25x6'),'landscape preset must be included');assert.ok(formatPresets('us').some(p=>p.id==='8.27x11.69'),'A4 must be included');
 assert.ok(Object.values(printFormatSchema.sources).every(url=>new URL(url).hostname==='kdp.amazon.com'));
});

test('all compatible trims have actual interior exporters, with independent cover review',()=>{
 assert.equal(planPrintFormat().nativeSupported,true);
 for(const trim of [[6,9],[8,10],[8.5,11],[8.27,11.69]]){const p=planPrintFormat({trim});assert.equal(p.status,'compatible');assert.equal(p.nativeSupported,true);assert.match(formatPlanResults(p),/implemented interior PDF exporter/);}
 for(const input of [{bleed:true},{pages:34},{ink:'black'},{ink:'standard',pages:72},{binding:'hardcover',trim:[6,9],pages:76}])assert.equal(planPrintFormat(input).nativeSupported,true);
 assert.equal(planPrintFormat({pages:25}).nativeSupported,false);
 assert.equal(planPrintFormat({ink:'standard',pages:32}).nativeSupported,false);
});

test('short book plans are rejected for standard color and hardcover without adding filler pages',()=>{
 for(const pages of [24,32]){const standard=planPrintFormat({ink:'standard',pages});assert.equal(standard.status,'incompatible');assert.match(standard.issues.join(' '),/at least 72 pages/);assert.equal(standard.pages,pages);assert.equal(standard.finalPages,pages);
 const hardcover=planPrintFormat({binding:'hardcover',trim:[6,9],pages});assert.equal(hardcover.status,'incompatible');assert.match(hardcover.issues.join(' '),/at least 75 pages/);}
 assert.equal(planPrintFormat({ink:'standard',pages:72}).status,'compatible');
 const odd=planPrintFormat({binding:'hardcover',trim:[6,9],pages:75});assert.equal(odd.status,'compatible');assert.equal(odd.pages,75);assert.equal(odd.finalPages,76);assert.match(odd.warnings.join(' '),/No pages are added/);
});

test('published page ceilings and ink/paper exceptions are enforced, including regional A4 limits',()=>{
 const examples=[{trim:[5,8],ink:'black',paper:'white',max:828},{trim:[5,8],ink:'black',paper:'cream',max:776},{trim:[8.25,6],ink:'premium',max:800},{trim:[8.5,8.5],ink:'premium',max:590},{trim:[8.5,11],ink:'black',paper:'groundwood',max:578},{trim:[8.27,11.69],ink:'black',paper:'cream',max:730},{trim:[8.27,11.69],ink:'premium',max:590},{market:'jp',trim:[8.27,11.69],ink:'premium',max:780}];
 for(const {max,...input} of examples){assert.equal(planPrintFormat({...input,pages:max}).status,'compatible',JSON.stringify(input));assert.equal(planPrintFormat({...input,pages:max+1}).status,'incompatible');}
 assert.equal(planPrintFormat({trim:[8.27,11.69],ink:'standard',pages:100}).status,'incompatible');
 assert.equal(planPrintFormat({ink:'premium',paper:'cream'}).status,'incompatible');
 assert.equal(planPrintFormat({market:'jp',trim:[5,7.4],ink:'standard',pages:100}).status,'incompatible');
 assert.equal(planPrintFormat({market:'jp',binding:'hardcover',trim:[6,9],pages:100}).status,'incompatible');
 assert.equal(planPrintFormat({binding:'hardcover',trim:[6,9],ink:'black',paper:'groundwood',pages:100}).status,'incompatible');
});

test('custom bounds are checked without inventing an unpublished maximum page count',()=>{
 for(const trim of [[4,6],[8.5,11.69],[4.25,8.4]]){const p=planPrintFormat({trim});assert.equal(p.status,'confirm');assert.deepEqual(p.limits,[24,null]);assert.equal(p.nativeSupported,true);}
 for(const trim of [[3.99,6],[8.51,10],[6,5.99],[6,11.7]])assert.equal(planPrintFormat({trim}).status,'incompatible');
 assert.equal(planPrintFormat({binding:'hardcover',trim:[8.5,8.5],pages:100}).status,'incompatible');
 for(const input of [{pages:NaN},{pages:'32'},{pages:1.5},{trim:[Infinity,9]},{trim:[0,9]},{trim:[6,9,1]},{bleed:'false'},{market:'other'}])assert.equal(planPrintFormat(input).status,'invalid');
});

test('interior bleed extends only the outside edge plus top/bottom and respects gutter thresholds',()=>{
 const p=planPrintFormat({trim:[6,9],bleed:true});assert.deepEqual([p.geometry.width,p.geometry.height],[6.125,9.25]);assert.deepEqual([p.geometry.widthPoints,p.geometry.heightPoints],[441,666]);assert.deepEqual([p.geometry.pixelWidth,p.geometry.pixelHeight],[1838,2775]);assert.equal(p.geometry.outerMargin,.375);assert.equal(p.geometry.gutter,.375);
 const a4=planPrintFormat({trim:[8.27,11.69]});assert.deepEqual([a4.geometry.pixelWidth,a4.geometry.pixelHeight],[2481,3507]);
 for(const [pages,gutter] of [[150,.375],[151,.5],[300,.5],[301,.625],[500,.625],[501,.75],[700,.75],[701,.875],[828,.875]])assert.equal(planPrintFormat({trim:[5,8],pages}).geometry.gutter,gutter);
 assert.equal(planPrintFormat({trim:[4.2,8],pages:1000}).geometry.gutter,null);
 assert.equal(planPrintFormat({trim:[6,9]}).geometry.largeTrim,false);assert.equal(planPrintFormat({trim:[6.14,9.21]}).geometry.largeTrim,true);
});

test('comparison table identifies all actual supported interior exporters',()=>{
 const state={market:'us',binding:'paperback',trim:[8.5,8.5],ink:'premium',paper:'white',bleed:false,pages:32};
 const html=formatComparisonRows(state);assert.equal((html.match(/<tr /g)||[]).length,16);assert.equal((html.match(/>Implemented</g)||[]).length,16);assert.equal((formatComparisonRows({...state,bleed:true}).match(/>Implemented</g)||[]).length,16);
 assert.match(formatPlanResults(planPrintFormat({trim:[4.2,8],pages:1000})),/Confirm with KDP/);
});

// Minimal DOM surface for the real delegated planner handlers; no browser or API.
function fakeContainer(){
 let nodes=[],html='';const attrs=s=>Object.fromEntries([...s.matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map(m=>[m[1],m[2]??'']));
 function node(tag,a,body=''){
  let inner='';const n={name:a.name,value:a.value??'',hidden:'hidden'in a,attributes:a,handlers:{},dataset:{},setAttribute(k,v){this.attributes[k]=v;},addEventListener(type,fn){(this.handlers[type]??=[]).push(fn);},fire(type,target){for(const fn of this.handlers[type]||[])fn({target});}};
  for(const [k,v] of Object.entries(a))if(k.startsWith('data-'))n.dataset[k.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=v;
  n.closest=()=>n;
  Object.defineProperty(n,'innerHTML',{get:()=>inner,set(v){inner=v;if(tag==='select'){const options=[...v.matchAll(/<option\b([^>]*)>/g)].map(m=>attrs(m[1]));n.value=(options.find(o=>'selected'in o)||options[0])?.value??'';}}});n.innerHTML=body;return n;
 }
 const c={querySelector(selector){return nodes.find(n=>selector[0]==='.'?(n.attributes.class||'').split(' ').includes(selector.slice(1)):(()=>{const m=selector.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/);return m&&m[1]in n.attributes&&(m[2]===undefined||n.attributes[m[1]]===m[2]);})())??null;}};
 Object.defineProperty(c,'innerHTML',{get:()=>html,set(v){html=v;nodes=[...v.matchAll(/<(div|section|input|select|button|p|tbody)\b([^>]*)>/g)].map(m=>node(m[1],attrs(m[2])));for(const m of v.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/g)){const a=attrs(m[1]);c.querySelector(`[name="${a.name}"]`).innerHTML=m[2];}}});
 return c;
}

test('planner interaction switches bindings, updates eligibility and preserves the active input node',()=>{
 const c=fakeContainer(),desk=renderFormatPlanner(c,{initial:{market:'us',binding:'paperback',trim:[8.5,8.5],ink:'premium',paper:'white',bleed:false,pages:32}}),q=s=>c.querySelector(s),host=q('.format-planner-root');
 assert.match(q('[data-format-results]').innerHTML,/implemented interior PDF exporter/);
 const binding=q('[name="binding"]');binding.value='hardcover';host.fire('change',binding);assert.deepEqual(desk.getState().trim,[5.5,8.5]);assert.match(q('[data-format-results]').innerHTML,/at least 75 pages/);
 const pages=q('[name="pages"]');pages.value='100';host.fire('input',pages);assert.equal(q('[name="pages"]'),pages,'editing results must not replace the active field');assert.match(q('[data-format-results]').innerHTML,/Fits listed rules/);assert.equal(desk.getState().pages,100);
 const market=q('[name="market"]');market.value='jp';host.fire('change',market);assert.match(q('[data-format-results]').innerHTML,/not supported on Amazon.co.jp/);
});

test('custom-size interaction stays staged and remounting does not retain delegated listeners',()=>{
 const initial={market:'us',binding:'paperback',trim:[8.5,8.5],ink:'premium',paper:'white',bleed:false,pages:32},c=fakeContainer(),desk=renderFormatPlanner(c,{initial}),q=s=>c.querySelector(s),host=q('.format-planner-root');
 const trim=q('[name="trim"]');trim.value='custom';host.fire('change',trim);assert.equal(q('[data-custom-trim]').hidden,false);
 const width=q('[name="width"]');width.value='6.25';host.fire('input',width);assert.deepEqual(desk.getState().trim,[6.25,8.5]);assert.match(q('[data-format-results]').innerHTML,/Confirm with KDP/);assert.deepEqual(initial.trim,[8.5,8.5],'the caller’s object must not be changed');
 const replacement=renderFormatPlanner(c,{initial}),nextHost=q('.format-planner-root');assert.notEqual(nextHost,host);assert.equal(nextHost.handlers.input.length,1);
 const pages=q('[name="pages"]');pages.value='24';nextHost.fire('input',pages);assert.equal(replacement.getState().pages,24);assert.equal(desk.getState().pages,32,'detached render must not receive events');
});
