// Shared arithmetic. No provider calls, charges, or account access.
export function economics(price,printCost=4.20,production=400,ads=0){
 if(![price,printCost,production,ads].every(Number.isFinite)||[price,printCost,production,ads].some(v=>v<0))throw new Error('Use non-negative numbers.');
 const rate=price>=9.99?.6:.5,royalty=price*rate-printCost,contribution=royalty-ads;
 return {rate,royalty,contribution,breakEven:production===0?0:contribution>0?Math.ceil(production/contribution):null};
}
export function estimateBookCosts(values){
 const fields=['price','printcost','budget','ads'],amounts={},missing=[],invalid=[];
 for(const field of fields){const raw=values[field];if(raw===null||raw===undefined||String(raw).trim()===''){missing.push(field);amounts[field]=null;continue;}const n=Number(raw);if(!Number.isFinite(n)||n<0)invalid.push(field);amounts[field]=n;}
 if(invalid.length||missing.some(f=>f!=='budget'))return {ready:false,missing,invalid};
 const numbers=economics(amounts.price,amounts.printcost,amounts.budget??0,amounts.ads);
 return {ready:true,missing,invalid,...numbers,budgetKnown:amounts.budget!==null,breakEven:amounts.budget===null?null:numbers.breakEven,after100:amounts.budget===null?null:numbers.contribution*100-amounts.budget};
}
