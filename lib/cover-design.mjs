import {defaultCoverDesign,coverGeometry} from '../public/cover-model.js';
const plain=v=>v&&typeof v==='object'&&!Array.isArray(v);
const color=v=>typeof v==='string'&&/^#[a-f0-9]{6}$/i.test(v);
const number=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max;
export function validateCoverDesign(value,book){
 const g=book?coverGeometry(book):{panelWidth:612,panelHeight:612},rectangle=v=>plain(v)&&number(v.x,0,g.panelWidth-10)&&number(v.y,0,g.panelHeight-10)&&number(v.w,10,g.panelWidth)&&number(v.h,10,g.panelHeight)&&v.x+v.w<=g.panelWidth+.000001&&v.y+v.h<=g.panelHeight+.000001;
 if(!plain(value)||value.version!==1||!plain(value.colors)||!['front','back','spine'].every(k=>color(value.colors[k]))||!['Source Serif 4','Source Sans 3'].includes(value.font)||!rectangle(value.image)||!Number.isInteger(value.image.scene)||value.image.scene<1||value.image.scene>(book?.scenes?.length??12)||!Array.isArray(value.textBoxes)||value.textBoxes.length!==4)throw new Error('Invalid cover design.');
 const defaults=defaultCoverDesign(),seen=new Set();
 for(const box of value.textBoxes){const expected=defaults.textBoxes.find(x=>x.id===box?.id);if(!expected||seen.has(box.id)||box.panel!==expected.panel||!rectangle(box)||!number(box.size,8,60)||!['left','center','right'].includes(box.align)||!color(box.color))throw new Error('Invalid cover text box.');seen.add(box.id);}
 return {version:1,colors:Object.fromEntries(['front','back','spine'].map(k=>[k,value.colors[k]])),font:value.font,image:Object.fromEntries(['scene','x','y','w','h'].map(k=>[k,value.image[k]])),textBoxes:defaults.textBoxes.map(defaultBox=>{const box=value.textBoxes.find(x=>x.id===defaultBox.id);return Object.fromEntries(['id','panel','x','y','w','h','size','align','color'].map(k=>[k,box[k]]));})};
}
export function coverForSave(input,current){
 if(!Object.hasOwn(input,'coverDesign')||input.coverDesign===undefined)return {coverDesign:current.coverDesign,changed:false};
 const coverDesign=validateCoverDesign(input.coverDesign,current);
 return {coverDesign,changed:JSON.stringify(coverDesign)!==JSON.stringify(current.coverDesign||defaultCoverDesign(current))};
}
