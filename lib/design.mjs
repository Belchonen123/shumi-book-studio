export const layouts={facing:'Facing pages · 32 pages',overlay:'Text over art + activities · 24 pages',single:'Single-sided with blank backs · 32 pages'};
export function defaultDesign(text,layout='facing'){
 return {background:'#fffdf7',image:{x:54,y:54,w:504,h:504,opacity:1,brightness:1,contrast:1,saturation:1,blur:0,rotation:0,flip:false},layers:[{id:'story',kind:'text',side:layout==='facing'?'text':'art',x:54,y:layout==='facing'?160:400,w:504,h:layout==='facing'?290:155,text,font:'Georgia',size:24,bold:false,italic:false,align:'left',color:'#253d34',fill:'#fffdf7',fillOpacity:layout==='facing'?0:.88,opacity:1,rotation:0,padding:15}]};
}
export function validateDesign(d){
 if(!d||typeof d!=='object'||!/^#[a-f0-9]{6}$/i.test(d.background)||!Array.isArray(d.layers)||d.layers.length>20)throw new Error('Invalid page design.');
 const finite=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
 const rect=x=>x&&finite(x.x,-612,612)&&finite(x.y,-612,612)&&finite(x.w,10,1224)&&finite(x.h,10,1224)&&finite(x.rotation,-180,180)&&finite(x.opacity,0,1);
 if(!rect(d.image)||!['brightness','contrast','saturation'].every(k=>finite(d.image[k],0,2))||!finite(d.image.blur,0,15)||typeof d.image.flip!=='boolean')throw new Error('Invalid image adjustment.');
 const ids=new Set();
 for(const l of d.layers){if(!rect(l)||typeof l.id!=='string'||l.id.length>80||ids.has(l.id)||!['text','rect','ellipse'].includes(l.kind)||!['text','art'].includes(l.side)||!/^#[a-f0-9]{6}$/i.test(l.fill)||!finite(l.fillOpacity,0,1)||!finite(l.padding,0,50))throw new Error('Invalid layer.');ids.add(l.id);
 if(l.kind==='text'&&(typeof l.text!=='string'||l.text.length>4000||!['Georgia','Arial','Verdana'].includes(l.font)||!finite(l.size,8,90)||!['left','center','right'].includes(l.align)||!/^#[a-f0-9]{6}$/i.test(l.color)||typeof l.bold!=='boolean'||typeof l.italic!=='boolean'))throw new Error('Invalid text layer.');}
 return structuredClone(d);
}
