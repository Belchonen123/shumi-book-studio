import {validateDesign} from './design.mjs';
import {validatePageSequence,applyPageOperation} from '../public/page-sequence.js';
export {defaultPageSequence,pageSequence,pageDescriptor,pageDesign,pageSequenceWarnings,MAX_PHYSICAL_PAGES} from '../public/page-sequence.js';
export function validateBookPageSequence(value,book){return validatePageSequence(value,book,{validateDesign});}
export function applyValidatedPageOperation(book,operation){return applyPageOperation(book,operation,{validateDesign});}
