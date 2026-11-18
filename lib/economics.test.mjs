import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateBookCosts} from '../public/economics.js';
const inputs={price:'12.99',printcost:'4.20',budget:'',ads:'0'};
test('unknown setup budget leaves recovery and profit unknown, while per-copy royalty is available',()=>{
 const result=estimateBookCosts(inputs);assert.equal(result.ready,true);assert.equal(result.budgetKnown,false);assert.equal(result.breakEven,null);assert.equal(result.after100,null);assert.ok(Math.abs(result.royalty-3.594)<1e-9);
});
test('an explicit zero budget differs from an empty field',()=>{
 const result=estimateBookCosts({...inputs,budget:'0'});assert.equal(result.budgetKnown,true);assert.equal(result.breakEven,0);assert.ok(Math.abs(result.after100-359.4)<1e-8);
});
test('missing, negative and nonnumeric inputs never produce plausible-looking estimates',()=>{
 for(const change of [{price:''},{printcost:' '},{ads:''},{price:'abc'},{budget:'-1'},{budget:'Infinity'}])assert.equal(estimateBookCosts({...inputs,...change}).ready,false);
});
test('entered costs and advertising change the recovery calculation',()=>{
 assert.equal(estimateBookCosts({...inputs,budget:'400',ads:'1.50'}).breakEven,192);
 assert.equal(estimateBookCosts({...inputs,budget:'400',ads:'9'}).breakEven,null);
});
