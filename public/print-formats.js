import schema from './print-formats.json' with {type:'json'};

// Catalogue and eligibility rules shared by planning and actual PDF geometry.
export const printFormatSchema=schema;
export const formatLabels={ink:{premium:'Premium color',standard:'Standard color',black:'Black ink'},paper:{white:'White',cream:'Cream',groundwood:'Groundwood'},market:{us:'Amazon.com',jp:'Amazon.co.jp listed sizes'}};
export const trimLabel=trim=>`${trim[0]} × ${trim[1]} in`;
const sameTrim=(a,b)=>a.length===2&&b.length===2&&a.every((n,i)=>Math.abs(n-b[i])<0.000001);
const rounded=n=>Math.round(n*1000000)/1000000;

export function formatPresets(market='us',binding='paperback'){
 if(!['us','jp'].includes(market)||!['paperback','hardcover'].includes(binding))return [];
 if(binding==='hardcover')return schema.hardcover.map(trim=>({id:trim.join('x'),trim:[...trim],label:trimLabel(trim)}));
 return schema.paperback[market].map(p=>({id:p.trim.join('x'),trim:[...p.trim],label:trimLabel(p.trim)}));
}

export function planPrintFormat(input={}){
 const market=input.market??'us',binding=input.binding??'paperback',ink=input.ink??'premium',paper=input.paper??'white',bleed=input.bleed??false;
 const trim=Array.isArray(input.trim)?[...input.trim]:[8.5,8.5],pages=input.pages??32,issues=[],warnings=[];
 const valid=typeof pages==='number'&&Number.isSafeInteger(pages)&&pages>0&&pages<=10000;
 if(!['us','jp'].includes(market))issues.push('Choose a supported marketplace table.');
 if(!['paperback','hardcover'].includes(binding))issues.push('Choose paperback or hardcover.');
 if(!['premium','standard','black'].includes(ink))issues.push('Choose an ink type.');
 if(!['white','cream','groundwood'].includes(paper))issues.push('Choose a paper type.');
 if(typeof bleed!=='boolean')issues.push('Choose whether the interior includes bleed.');
 if(!valid)issues.push('Enter a whole-number page count from 1 to 10,000.');
 const trimValid=trim.length===2&&trim.every(v=>typeof v==='number'&&Number.isFinite(v)&&v>0);
 if(!trimValid)issues.push('Enter a valid width and height in inches.');
 if(issues.length)return {status:'invalid',issues,warnings,limits:null,nativeSupported:false,geometry:null,market,binding,ink,paper,bleed,trim,pages};

 const finalPages=pages%2?pages+1:pages;
 if(finalPages!==pages)warnings.push(`KDP rounds an odd interior page count up to ${finalPages}. No pages are added to your book here.`);
 let limits=null,listed=false;
 if(binding==='paperback'){
  const preset=schema.paperback[market].find(p=>sameTrim(p.trim,trim));listed=!!preset;
  const range=schema.customPaperback;
  if(trim[0]<range.width[0]||trim[0]>range.width[1]||trim[1]<range.height[0]||trim[1]>range.height[1])issues.push('Paperback custom trims must be 4–8.5 inches wide and 6–11.69 inches high.');
  if(ink!=='black'&&paper!=='white')issues.push('Color printing requires white paper.');
  if(market==='jp'&&ink==='standard')issues.push('KDP’s trim-size table marks standard color unavailable on Amazon.co.jp. Confirm current availability in KDP.');
  if(preset){limits=schema.paperbackLimits[preset.limits][`${ink}:${paper}`]||null;if(!limits&&!issues.length)issues.push('This ink and paper combination is not listed for the selected trim.');}
  else{
   limits=[ink==='standard'?72:24,null];
   warnings.push('Custom trim: the published table does not give a maximum for this exact combination. Confirm its availability and page limit in KDP.');
  }
 }else{
  listed=schema.hardcover.some(t=>sameTrim(t,trim));
  if(!listed)issues.push('KDP hardcover uses five fixed trim sizes; custom hardcover sizes are unavailable.');
  if(market==='jp')issues.push('KDP hardcover publishing is not supported on Amazon.co.jp.');
  if(ink==='standard')issues.push('Standard color is unavailable for KDP hardcover.');
  if(paper==='groundwood'||(ink==='premium'&&paper!=='white'))issues.push('Hardcover supports black ink on white or cream, or premium color on white.');
  limits=[...schema.hardcoverLimits];
  warnings.push('Hardcover needs its own case-laminate cover template with wrap and hinges. A paperback cover cannot be reused.');
 }
 if(limits){if(finalPages<limits[0])issues.push(`${formatLabels.ink[ink]} ${binding} needs at least ${limits[0]} pages; this plan has ${pages}.`);if(limits[1]&&finalPages>limits[1])issues.push(`This combination allows at most ${limits[1]} pages; the rounded count is ${finalPages}.`);}
 const width=rounded(trim[0]+(bleed?.125:0)),height=rounded(trim[1]+(bleed?.25:0));
 const gutter=finalPages<=150?.375:finalPages<=300?.5:finalPages<=500?.625:finalPages<=700?.75:finalPages<=828?.875:null;
 if(gutter===null)warnings.push('The published margin table ends at 828 pages. Confirm both the page limit and gutter with KDP.');
 const nativeSupported=!issues.length&&pages%2===0&&pages<=828;
 return {status:issues.length?'incompatible':listed?'compatible':'confirm',issues,warnings,limits,listed,nativeSupported,market,binding,ink,paper,bleed,trim,pages,finalPages,
  geometry:{width,height,widthPoints:rounded(width*72),heightPoints:rounded(height*72),pixelWidth:Math.ceil(width*300),pixelHeight:Math.ceil(height*300),gutter,outerMargin:bleed?.375:.25,largeTrim:trim[0]>6.12||trim[1]>9}};
}

export function nativeFormatSummary(){return 'Listed KDP trims and custom paperback sizes · bleed or no bleed · eligible ink and paper · editable physical page order. Hardcover covers require matching KDP template dimensions.';}
