export function pageLayers(design,side){
 return [...(side==='art'?[{id:'image',layer:design.image}]:[]),...design.layers.filter(layer=>layer.side===side).map(layer=>({id:layer.id,layer}))];
}
export function expandedSelection(design,ids,side){
 const entries=pageLayers(design,side),wanted=new Set(ids),groups=new Set(entries.filter(entry=>wanted.has(entry.id)&&entry.layer.groupId).map(entry=>entry.layer.groupId));
 return entries.filter(entry=>wanted.has(entry.id)||groups.has(entry.layer.groupId)).map(entry=>entry.id);
}
export function clickedSelection(design,current,id,side,{additive=false,individual=false}={}){
 const entries=pageLayers(design,side);if(!entries.some(entry=>entry.id===id))return [];
 const unit=individual?[id]:expandedSelection(design,[id],side);
 if(!additive)return unit;
 const next=new Set(current),remove=unit.every(id=>next.has(id));
 for(const member of unit)if(remove)next.delete(member);else next.add(member);
 return entries.filter(entry=>next.has(entry.id)).map(entry=>entry.id);
}
export function selectedEntries(design,ids,side){const selected=new Set(ids);return pageLayers(design,side).filter(entry=>selected.has(entry.id));}
export function selectionBounds(entries){
 if(!entries.length)return null;
 const bounds=entries.map(({layer})=>{const angle=layer.rotation*Math.PI/180,w=Math.abs(Math.cos(angle))*layer.w+Math.abs(Math.sin(angle))*layer.h,h=Math.abs(Math.sin(angle))*layer.w+Math.abs(Math.cos(angle))*layer.h;return {x:layer.x+layer.w/2-w/2,y:layer.y+layer.h/2-h/2,w,h};});
 const x=Math.min(...bounds.map(b=>b.x)),y=Math.min(...bounds.map(b=>b.y));
 return {x,y,w:Math.max(...bounds.map(b=>b.x+b.w))-x,h:Math.max(...bounds.map(b=>b.y+b.h))-y};
}
export function translatedSelection(entries,dx,dy){
 if(entries.some(({layer})=>layer.locked))throw new Error('Unlock every selected layer before moving this selection.');
 if(!entries.length||!Number.isFinite(dx)||!Number.isFinite(dy))return [];
 const boundedX=Math.max(Math.max(...entries.map(({layer})=>-1440-layer.x)),Math.min(Math.min(...entries.map(({layer})=>1440-layer.x)),dx));
 const boundedY=Math.max(Math.max(...entries.map(({layer})=>-1440-layer.y)),Math.min(Math.min(...entries.map(({layer})=>1440-layer.y)),dy));
 return entries.map(({id,layer})=>({id,x:Math.round((layer.x+boundedX)*1000)/1000,y:Math.round((layer.y+boundedY)*1000)/1000}));
}
export function cleanGroups(design){
 const entries=[{id:'image',layer:design.image},...design.layers.map(layer=>({id:layer.id,layer}))],counts=new Map();
 for(const {layer}of entries)if(layer.groupId)counts.set(layer.groupId,(counts.get(layer.groupId)||0)+1);
 for(const {layer}of entries)if(layer.groupId&&counts.get(layer.groupId)<2)delete layer.groupId;
}
export function copySelection(entries){
 if(entries.some(entry=>entry.id==='image'))throw new Error('A scene has one base artwork layer. Select text or shapes to copy or duplicate.');
 return entries.map(({layer})=>structuredClone(layer));
}
export function duplicateLayers(layers,side,idFactory,existingCount=0){
 if(existingCount+layers.length>20)throw new Error('This scene supports up to 20 text and shape layers.');
 const groups=new Map(),counts=new Map();
 for(const layer of layers)if(layer.groupId)counts.set(layer.groupId,(counts.get(layer.groupId)||0)+1);
 const entries=layers.map(layer=>({id:layer.id,layer:{...layer,locked:false}})),moves=translatedSelection(entries,18,18);
 return layers.map((source,index)=>{
  const layer=structuredClone(source);layer.id=idFactory();layer.side=side;layer.locked=false;layer.hidden=false;layer.x=moves[index].x;layer.y=moves[index].y;
  if(layer.groupId&&counts.get(layer.groupId)>1){if(!groups.has(layer.groupId))groups.set(layer.groupId,'g_'+idFactory());layer.groupId=groups.get(layer.groupId);}else delete layer.groupId;
  return layer;
 });
}
