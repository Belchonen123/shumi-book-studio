import test from 'node:test';
import assert from 'node:assert/strict';
import {mountContinuity} from '../public/continuity-ui.js';
import {mountManuscriptReview} from '../public/manuscript-review-ui.js';

test('hosted review panels explain availability without offering unsupported paid requests',()=>{
 const previous=globalThis.shumiEnvironment;globalThis.shumiEnvironment='sites';
 try {
  for(const mount of [mountContinuity,mountManuscriptReview]){
   const container={innerHTML:'',addEventListener(){throw new Error('Unsupported paid handler must not be installed');}};
   const dispose=mount(container,{getBook(){throw new Error('Hosted unsupported review must not read a book or call AI');}});
   assert.match(container.innerHTML,/local studio/);assert.doesNotMatch(container.innerHTML,/<button/);dispose();
  }
 }finally{if(previous===undefined)delete globalThis.shumiEnvironment;else globalThis.shumiEnvironment=previous;}
});
