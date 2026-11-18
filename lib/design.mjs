export const layouts={facing:'Facing pages · 32 pages',overlay:'Text over art + activities · 24 pages',single:'Single-sided with blank backs · 32 pages'};
export function defaultDesign(text,layout='facing'){
 return {background:'#fffdf7',snapping:{enabled:false,step:6},image:{locked:false,hidden:false,aspectLocked:true,x:54,y:54,w:504,h:504,opacity:1,brightness:1,contrast:1,saturation:1,blur:0,rotation:0,flip:false},layers:[{id:'story',locked:false,hidden:false,aspectLocked:false,kind:'text',side:layout==='facing'?'text':'art',x:54,y:layout==='facing'?160:400,w:504,h:layout==='facing'?290:155,text,font:'Source Serif 4',size:24,bold:false,italic:false,align:'left',color:'#253d34',fill:'#fffdf7',fillOpacity:layout==='facing'?0:.88,opacity:1,rotation:0,padding:15}]};
}
export function validateDesign(d){
 if(!d||typeof d!=='object'||!/^#[a-f0-9]{6}$/i.test(d.background)||!Array.isArray(d.layers)||d.layers.length>20)throw new Error('Invalid page design.');
 const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
 const flags=x=>['locked','hidden','aspectLocked'].every(k=>x[k]===undefined||typeof x[k]==='boolean')&&(x.groupId===undefined||typeof x.groupId==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(x.groupId));
 const rect=x=>x&&flags(x)&&(x.radius===undefined||finite(x.radius,0,720))&&finite(x.x,-1440,1440)&&finite(x.y,-1440,1440)&&finite(x.w,1,2880)&&finite(x.h,1,2880)&&finite(x.rotation,-180,180)&&finite(x.opacity,0,1);
 if(!rect(d.image)||!['brightness','contrast','saturation'].every(k=>finite(d.image[k],0,2))||!finite(d.image.blur,0,15)||typeof d.image.flip!=='boolean')throw new Error('Invalid image adjustment.');
 if(d.snapping!==undefined&&(!d.snapping||typeof d.snapping.enabled!=='boolean'||!finite(d.snapping.step,1,36)))throw new Error('Invalid grid snapping settings.');
 const ids=new Set();
 for(const l of d.layers){if(!rect(l)||typeof l.id!=='string'||l.id.length>80||ids.has(l.id)||!['text','rect','ellipse'].includes(l.kind)||!['text','art'].includes(l.side)||!/^#[a-f0-9]{6}$/i.test(l.fill)||!finite(l.fillOpacity,0,1)||!finite(l.padding,0,120))throw new Error('Invalid layer.');ids.add(l.id);
 if(l.kind==='text'&&(typeof l.text!=='string'||l.text.length>4000||!['Source Serif 4','Source Sans 3','Georgia','Arial','Verdana'].includes(l.font)||!finite(l.size,4,180)||!['left','center','right'].includes(l.align)||!/^#[a-f0-9]{6}$/i.test(l.color)||typeof l.bold!=='boolean'||typeof l.italic!=='boolean'))throw new Error('Invalid text layer.');}
 const groupSides=new Map();for(const layer of [{...d.image,side:'art'},...d.layers])if(layer.groupId){const side=groupSides.get(layer.groupId);if(side&&side!==layer.side)throw new Error('A layer group must stay on one page side.');groupSides.set(layer.groupId,layer.side);}
 const result=structuredClone(d);result.snapping=result.snapping||{enabled:false,step:6};for(const layer of [result.image,...result.layers])for(const key of ['locked','hidden','aspectLocked'])layer[key]=layer[key]??false;return result;
}
