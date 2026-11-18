import {planPrintFormat} from './print-formats.js';

export const defaultBookFormat=Object.freeze({trim:Object.freeze([8.5,8.5]),pages:32,ink:'premium color',paper:'white',bleed:false,binding:'paperback',market:'us'});
const inks={premium:'premium color','premium color':'premium color',standard:'standard color','standard color':'standard color',black:'black','black ink':'black'};
export const plannerInk=ink=>({'premium color':'premium','standard color':'standard','black ink':'black'}[ink]||ink);
const rounded=n=>Math.round(n*1000000)/1000000;

// Coordinates throughout the editor are trim-relative PDF points (72 = one inch).
// Eligibility is separate: an unfinished 32-page hardcover remains editable.
export function normalizeBookFormat(bookOrFormat={},options={}){
 const raw=bookOrFormat?.format||bookOrFormat||{},f={...defaultBookFormat,...raw,trim:[...(raw.trim||defaultBookFormat.trim)]};
 f.ink=inks[f.ink]||f.ink;
 if(options.pages!==undefined)f.pages=options.pages;
 if(f.trim.length!==2||!f.trim.every(n=>typeof n==='number'&&Number.isFinite(n)&&n>=1&&n<=20))throw new Error('Enter a valid trim width and height in inches.');
 if(!Number.isSafeInteger(f.pages)||f.pages<1||f.pages>10000)throw new Error('Enter a whole-number page count from 1 to 10,000.');
 if(!['premium color','standard color','black'].includes(f.ink)||!['white','cream','groundwood'].includes(f.paper)||!['paperback','hardcover'].includes(f.binding)||!['us','jp'].includes(f.market)||typeof f.bleed!=='boolean')throw new Error('Choose a supported binding, ink, paper, marketplace and bleed setting.');
 return structuredClone(f);
}

export function pageGeometry(bookOrFormat,pageNumber=1){
 const f=normalizeBookFormat(bookOrFormat),trimWidth=rounded(f.trim[0]*72),trimHeight=rounded(f.trim[1]*72),bleed=f.bleed?9:0,even=pageNumber%2===0;
 const gutter=(f.pages<=150?.375:f.pages<=300?.5:f.pages<=500?.625:f.pages<=700?.75:.875)*72;
 // KDP's .375-inch outside margin with bleed includes the .125-inch bleed.
 const outerMargin=18,x=even?outerMargin:gutter,right=even?gutter:outerMargin;
 return {trimWidth,trimHeight,width:trimWidth,height:trimHeight,pdfWidth:rounded(trimWidth+bleed),pdfHeight:rounded(trimHeight+bleed*2),offsetX:even?bleed:0,offsetY:bleed,bleed,gutter,outerMargin,safe:{x,y:outerMargin,w:rounded(trimWidth-x-right),h:rounded(trimHeight-outerMargin*2)}};
}

export function printFormatIssues(bookOrFormat){
 let f;try{f=normalizeBookFormat(bookOrFormat);}catch(error){return [error.message];}
 const p=planPrintFormat({...f,ink:plannerInk(f.ink)}),issues=[...p.issues];
 if(f.pages%2)issues.push('Use an even number of physical pages. Add an intentional blank page if needed; Shumi does not silently pad the book.');
 if(f.pages>828)issues.push('Shumi supports at most 828 physical print pages.');
 return [...new Set(issues)];
}

export function printFormatWarnings(bookOrFormat){
 const f=normalizeBookFormat(bookOrFormat);return planPrintFormat({...f,ink:plannerInk(f.ink)}).warnings;
}

export function resizeDesign(design,fromFormat,toFormat){
 const from=pageGeometry(fromFormat),to=pageGeometry(toFormat),sx=to.width/from.width,sy=to.height/from.height,out=structuredClone(design),issues=[];
 if(sx===1&&sy===1)return {design:out,issues};
 const records=[...(out?.image?[out.image]:[]),...(out?.layers||[])];
 for(const layer of records)if(layer.locked)issues.push(`Unlock ${layer.id||'the artwork'} before changing trim size.`);
 if(issues.length)return {design:out,issues};
 const scale=Math.min(sx,sy);
 for(const layer of records){
  if(layer.aspectLocked){const w=layer.w*scale,h=layer.h*scale;layer.x=rounded((layer.x+layer.w/2)*sx-w/2);layer.y=rounded((layer.y+layer.h/2)*sy-h/2);layer.w=rounded(w);layer.h=rounded(h);}
  else{for(const key of ['x','w'])if(typeof layer[key]==='number')layer[key]=rounded(layer[key]*sx);for(const key of ['y','h'])if(typeof layer[key]==='number')layer[key]=rounded(layer[key]*sy);}
  for(const key of ['size','padding','blur','radius'])if(typeof layer[key]==='number')layer[key]=rounded(layer[key]*scale);
 }
 return {design:out,issues};
}
