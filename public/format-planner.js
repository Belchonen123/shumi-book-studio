import {printFormatSchema,formatLabels,formatPresets,planPrintFormat,trimLabel,nativeFormatSummary} from './print-formats.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const defaults=()=>({market:'us',binding:'paperback',trim:[8.5,8.5],ink:'premium',paper:'white',bleed:false,pages:32});
let remembered=defaults();
const choices=(values,current)=>Object.entries(values).map(([value,label])=>`<option value="${esc(value)}" ${value===current?'selected':''}>${esc(label)}</option>`).join('');
const statusLabel={compatible:'Fits listed rules',incompatible:'Does not fit',confirm:'Confirm with KDP',invalid:'Complete the plan'};

export function formatPlanResults(plan){
 const geometry=plan.geometry;
 return `<section class="format-verdict format-verdict-${plan.status}" aria-live="polite"><p class="eyebrow">KDP SIZE & PAGE RULES</p><h2>${statusLabel[plan.status]}</h2>${plan.issues.length?`<ul>${plan.issues.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:`<p>${esc(trimLabel(plan.trim))} · ${esc(formatLabels.ink[plan.ink])} · ${esc(plan.pages)} pages${plan.limits?.[1]?`. Listed range: ${plan.limits[0]}–${plan.limits[1]} pages.`:'.'}</p>`}${plan.warnings.map(x=>`<p class="fine">${esc(x)}</p>`).join('')}</section>
 <section class="format-export-status"><p class="eyebrow">SHUMI PDF EXPORT</p><strong>${plan.nativeSupported?'This format has an implemented interior PDF exporter.':'Resolve the page and format requirements before print export.'}</strong><p>${plan.nativeSupported?'Use Book format in your book to resize its actual design. Book review, source resolution and print preflight still apply. Hardcover covers need the exact KDP template dimensions.':'The planner does not alter saved books. Use the book editor to change its format or page order.'}</p></section>
 ${geometry?`<section class="format-measurements"><h3>File preparation</h3><dl><div><dt>Interior PDF page</dt><dd>${geometry.width} × ${geometry.height} in</dd></div><div><dt>Full-page image at 300 PPI</dt><dd>${geometry.pixelWidth.toLocaleString('en-US')} × ${geometry.pixelHeight.toLocaleString('en-US')} pixels</dd></div><div><dt>Minimum inside margin</dt><dd>${geometry.gutter===null?'Confirm with KDP':geometry.gutter+' in'}</dd></div><div><dt>Minimum outer / top / bottom</dt><dd>${geometry.outerMargin} in</dd></div><div><dt>Pricing trim category</dt><dd>${geometry.largeTrim?'Large':'Regular'}</dd></div></dl><p class="fine">Submit single PDF pages. The pixel target is for artwork filling the entire PDF page; actual source resolution must be checked at its placed size. A pixel target does not upscale your images.</p>${plan.binding==='hardcover'?'<p class="fine">Use KDP’s hardcover template for exact cover-board, wrap and hinge dimensions.</p>':''}</section>`:''}`;
}

function trimPreview(plan){
 if(!plan.geometry)return '<p class="fine">Enter valid dimensions to preview the page shape.</p>';
 const w=plan.trim[0],h=plan.trim[1],factor=Math.min(190/w,220/h),pw=w*factor,ph=h*factor,x=(270-pw)/2,y=28;
 return `<svg class="format-page-shape" viewBox="0 0 270 290" role="img" aria-label="${esc(trimLabel(plan.trim))} page proportions"><rect x="${x+5}" y="${y+5}" width="${pw}" height="${ph}" rx="2" fill="#dce3d3"/><rect x="${x}" y="${y}" width="${pw}" height="${ph}" rx="2" fill="#fffef8" stroke="#809378"/><rect x="${x+.5*factor}" y="${y+.5*factor}" width="${Math.max(1,pw-factor)}" height="${Math.max(1,ph-factor)}" fill="#ecf0e4"/><text x="135" y="${y+ph/2-2}" text-anchor="middle" fill="#244b40">${w} × ${h}</text><text x="135" y="${y+ph/2+20}" text-anchor="middle" class="format-svg-small" fill="#65755b">inches</text><text x="135" y="${y+ph+27}" text-anchor="middle" class="format-svg-small" fill="#65755b">Proportions only · no book is resized</text></svg>`;
}

export function formatComparisonRows(state){
 return formatPresets(state.market,state.binding).map(p=>{
  const plan=planPrintFormat({...state,trim:p.trim}),selected=p.trim.every((v,i)=>v===state.trim[i]);
  return `<tr ${selected?'class="is-selected"':''}><th scope="row"><button type="button" data-format-trim="${p.id}" aria-pressed="${selected}">${esc(p.label)}</button></th><td>${plan.limits?`${plan.limits[0]}–${plan.limits[1]??'confirm'}`:'Unavailable'}</td><td><span class="format-chip format-chip-${plan.status}">${statusLabel[plan.status]}</span></td><td>${plan.nativeSupported?'Implemented':'Resolve requirements'}</td></tr>`;
 }).join('');
}

export function renderFormatPlanner(container,{initial}={}){
 const state=structuredClone(initial||remembered),q=s=>container.querySelector(s);
 container.innerHTML=`<div class="format-planner-root"><div class="intro"><div><p class="eyebrow">CHOOSE THE RIGHT BOOK SHAPE</p><h1>Print format planner.</h1><p>Compare KDP’s listed sizes, page requirements and image targets before designing a new edition.</p></div></div>
 <div class="format-support-banner"><strong>Current Shumi export</strong><p>${nativeFormatSummary()}</p><span>Planning does not change a book. Apply a format inside the book editor to resize its design and exported PDF.</span></div>
 <div class="format-workbench"><section class="panel format-controls"><h2>Your proposed edition</h2>
 <div class="format-field-pair"><label class="field">Published size table<select name="market">${choices(formatLabels.market,state.market)}</select></label><label class="field">Binding<select name="binding">${choices({paperback:'Paperback',hardcover:'Hardcover'},state.binding)}</select></label></div>
 <label class="field">Trim size · width × height<select name="trim"></select></label>
 <div class="format-field-pair" data-custom-trim hidden><label class="field">Width · inches<input name="width" type="number" min="4" max="8.5" step=".01" value="${esc(state.trim[0])}"></label><label class="field">Height · inches<input name="height" type="number" min="6" max="11.69" step=".01" value="${esc(state.trim[1])}"></label></div>
 <div class="format-field-pair"><label class="field">Ink<select name="ink">${choices(formatLabels.ink,state.ink)}</select></label><label class="field">Paper<select name="paper">${choices(formatLabels.paper,state.paper)}</select></label></div>
 <div class="format-field-pair"><label class="field">Interior page count<input name="pages" type="number" min="1" max="10000" step="1" value="${esc(state.pages)}" aria-describedby="format-pages-help"></label><label class="field">Interior edges<select name="bleed"><option value="false" ${!state.bleed?'selected':''}>No bleed</option><option value="true" ${state.bleed?'selected':''}>Artwork reaches the edge</option></select></label></div>
 <p class="fine" id="format-pages-help">Include front matter, story, activities and blank pages. The page organizer controls the actual page count. This planner never adds filler pages.</p><div class="format-quick-pages"><button class="button" type="button" data-format-pages="24">Try 24 pages</button><button class="button" type="button" data-format-pages="32">Try 32 pages</button></div><div data-format-preview></div></section>
 <div class="panel format-results" data-format-results></div></div>
 <section class="panel format-catalogue"><h2>Every size in this table</h2><p class="fine" data-format-table-note></p><div class="format-table-scroll"><table><caption class="format-visually-hidden">Compare all listed trims using the selected page count, ink, paper and binding</caption><thead><tr><th scope="col">Trim size</th><th scope="col">Listed page range</th><th scope="col">Your proposed edition</th><th scope="col">Shumi export</th></tr></thead><tbody data-format-rows></tbody></table></div></section>
 <section class="format-sources"><p class="fine">Specifications checked ${printFormatSchema.checkedAt}. These checks cover format compatibility, not content quality, rights, distribution eligibility or KDP acceptance. Other marketplaces can differ; confirm the publishing options and template for your actual edition.</p><p><a href="${printFormatSchema.sources.sizes}" target="_blank" rel="noopener noreferrer">KDP trim sizes & margins</a> · <a href="${printFormatSchema.sources.options}" target="_blank" rel="noopener noreferrer">Print options & custom sizes</a> · <a href="${printFormatSchema.sources.calculator}" target="_blank" rel="noopener noreferrer">KDP cover calculator</a> · <a href="${printFormatSchema.sources.hardcoverCover}" target="_blank" rel="noopener noreferrer">Hardcover cover guide</a></p></section></div>`;
 const host=q('.format-planner-root');
 function trims(keep=true){
  const presets=formatPresets(state.market,state.binding),match=presets.find(p=>p.trim.every((n,i)=>n===state.trim[i]));
  if(!match&&state.binding==='hardcover'){state.trim=[...presets[0].trim];}
  if(!keep&&!match&&state.binding==='paperback')state.trim=[...presets[0].trim];
  const current=presets.find(p=>p.trim.every((n,i)=>n===state.trim[i]));
  q('[name="trim"]').innerHTML=presets.map(p=>`<option value="${p.id}" ${p===current?'selected':''}>${p.label}</option>`).join('')+(state.binding==='paperback'?`<option value="custom" ${!current?'selected':''}>Custom paperback size</option>`:'');
  q('[name="width"]').value=state.trim[0];q('[name="height"]').value=state.trim[1];
  q('[data-custom-trim]').hidden=q('[name="trim"]').value!=='custom';
 }
 function paint(){
  remembered=structuredClone(state);const plan=planPrintFormat(state);
  q('[data-format-results]').innerHTML=formatPlanResults(plan);q('[data-format-preview]').innerHTML=trimPreview(plan);q('[data-format-rows]').innerHTML=formatComparisonRows(state);
  q('[data-format-table-note]').textContent=state.binding==='hardcover'?'All five listed hardcover sizes. Hardcover is unavailable in Japan; standard color and groundwood are unavailable for hardcover.':state.market==='us'?'All 16 paperback presets in the Amazon.com table. Choose Custom paperback size above to check another size.':'All 12 paperback trims in the Japan-specific table. Regional availability takes priority over the generic ink columns; confirm standard color availability in KDP.';
  q('[name="pages"]').setAttribute('aria-invalid',String(!Number.isInteger(state.pages)||state.pages<1||state.pages>10000));
  return plan;
 }
 host.addEventListener('change',e=>{
  const name=e.target.name;
  if(['market','binding'].includes(name)){state[name]=e.target.value;trims(false);paint();}
  else if(name==='trim'){const selected=e.target.value;q('[data-custom-trim]').hidden=selected!=='custom';if(selected==='custom')state.trim=[Number(q('[name="width"]').value),Number(q('[name="height"]').value)];else{state.trim=selected.split('x').map(Number);q('[name="width"]').value=state.trim[0];q('[name="height"]').value=state.trim[1];}paint();}
  else if(['ink','paper'].includes(name)){state[name]=e.target.value;paint();}
  else if(name==='bleed'){state.bleed=e.target.value==='true';paint();}
 });
 host.addEventListener('input',e=>{const name=e.target.name;if(name==='pages'){state.pages=Number(e.target.value);paint();}else if(name==='width'||name==='height'){state.trim[name==='width'?0:1]=Number(e.target.value);paint();}});
 host.addEventListener('click',e=>{const t=e.target.closest('[data-format-trim],[data-format-pages]');if(!t)return;if(t.dataset.formatTrim){state.trim=t.dataset.formatTrim.split('x').map(Number);trims();}else{state.pages=Number(t.dataset.formatPages);q('[name="pages"]').value=state.pages;}paint();});
 trims();paint();
 return {getState:()=>structuredClone(state)};
}
