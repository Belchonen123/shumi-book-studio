import {readFile} from 'node:fs/promises';
import {physicalPages,pagePlan} from '../public/page-model.js';
import {coverPlan,coverIssues} from '../public/cover-model.js';
import {normalizeBookFormat,printFormatIssues,printFormatWarnings} from '../public/book-format.js';
const book=JSON.parse(await readFile(process.argv[2],'utf8'));
process.stdout.write(JSON.stringify({format:normalizeBookFormat(book),pages:physicalPages(book),pagePlan:pagePlan(book),coverPlan:coverPlan(book),issues:[...printFormatIssues(book),...coverIssues(book)],warnings:printFormatWarnings(book)}));
