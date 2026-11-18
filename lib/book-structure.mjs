import {normalizeBookFormat,resizeDesign} from '../public/book-format.js';
import {defaultPageSequence,validatePageSequence} from '../public/page-sequence.js';
import {validateDesign,layouts} from './design.mjs';

export function structureForSave(input,book){
 const layout=input.layout??book.layout??'facing';
 if(!Object.hasOwn(layouts,layout))throw new Error('Choose a supported layout.');
 const draft={...book,layout};
 let pageSequence=input.pageSequence===null?undefined:input.pageSequence??book.pageSequence;
 if(pageSequence!==undefined)pageSequence=validatePageSequence(pageSequence,draft,{validateDesign});
 const pages=pageSequence?.length??defaultPageSequence(draft).length;
 if(input.format?.pages!==undefined&&input.format.pages!==pages)throw new Error('The page count must match the selected layout or physical page sequence.');
 const format=normalizeBookFormat({...book.format,...input.format},{pages});
 if(JSON.stringify(format.trim)!==JSON.stringify(book.format.trim)){
  const designs=[...book.scenes.map(s=>s.design),...(book.pageSequence||[]).flatMap(p=>p.design?[p.design]:[])];
  const issues=designs.flatMap(d=>resizeDesign(d,book.format,format).issues);
  if(issues.length)throw new Error('Unlock artwork and layers before changing trim size.');
 }
 return {layout,pages,format,pageSequence,changed:layout!==book.layout||JSON.stringify(format)!==JSON.stringify(normalizeBookFormat(book))||JSON.stringify(pageSequence)!==JSON.stringify(book.pageSequence)};
}
