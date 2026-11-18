import {unzlibSync} from 'fflate';

export const REFERENCE_UPLOAD_LIMITS=Object.freeze({bytes:20*1024*1024,edge:4096,pixels:16000000,sourcePixels:100000000});
const fail=message=>{throw Object.assign(new Error(message),{status:400});};
const crcTable=Uint32Array.from({length:256},(_,i)=>{let value=i;for(let bit=0;bit<8;bit++)value=value&1?0xedb88320^(value>>>1):value>>>1;return value>>>0;});
function crc(bytes){let value=0xffffffff;for(const byte of bytes)value=crcTable[(value^byte)&255]^(value>>>8);return (value^0xffffffff)>>>0;}
function adler(bytes){let a=1,b=0;for(let start=0;start<bytes.length;start+=5552){for(let i=start;i<Math.min(start+5552,bytes.length);i++){a+=bytes[i];b+=a;}a%=65521;b%=65521;}return ((b<<16)|a)>>>0;}
function table(lengths){
 const counts=new Uint16Array(16);for(const n of lengths){if(n<0||n>15)fail('Invalid PNG compression code.');if(n)counts[n]++;}
 let left=1;for(let n=1;n<=15;n++){left=left*2-counts[n];if(left<0)fail('Invalid PNG compression tree.');}
 const next=new Uint16Array(16),maps=[];let code=0;for(let n=1;n<=15;n++){code=(code+counts[n-1])<<1;next[n]=code;if(counts[n])maps[n]=new Map();}
 lengths.forEach((n,symbol)=>{if(n){let c=next[n]++,reversed=0;for(let i=0;i<n;i++){reversed=reversed*2+(c&1);c>>>=1;}maps[n].set(reversed,symbol);}});return maps;
}
const lengthBase=[3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const lengthExtra=[0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const distanceBase=[1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const distanceExtra=[0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const fixedLiteral=table(Array.from({length:288},(_,i)=>i<144?8:i<256?9:i<280?7:8)),fixedDistance=table(Array(32).fill(5));
/** Count DEFLATE output before allocation/inflate so oversized streams fail promptly. */
function boundedDeflate(data,expected){
 let position=0,written=0,blocks=0,final=false;
 const bits=n=>{if(position+n>data.length*8)fail('Truncated PNG compression stream.');let value=0;for(let i=0;i<n;i++,position++)value|=((data[position>>>3]>>>(position&7))&1)<<i;return value;};
 const symbol=tree=>{let code=0;for(let n=1;n<=15;n++){code|=bits(1)<<(n-1);const value=tree[n]?.get(code);if(value!==undefined)return value;}fail('Invalid PNG compression symbol.');};
 const add=n=>{written+=n;if(written>expected)fail('PNG expands beyond its declared dimensions.');};
 while(!final){if(++blocks>4096)fail('PNG compression stream is too complex.');final=Boolean(bits(1));const type=bits(2);
  if(type===0){position=(position+7)&~7;const size=bits(16),inverse=bits(16);if((size^inverse)!==65535)fail('Invalid PNG stored block.');add(size);if(position+size*8>data.length*8)fail('Truncated PNG stored block.');position+=size*8;continue;}
  if(type===3)fail('Invalid PNG compression block.');let literals=fixedLiteral,distances=fixedDistance;
  if(type===2){const literalCount=bits(5)+257,distanceCount=bits(5)+1,codeCount=bits(4)+4;if(literalCount>286)fail('Invalid PNG compression alphabet.');const order=[16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15],codes=Array(19).fill(0);for(let i=0;i<codeCount;i++)codes[order[i]]=bits(3);const codeTree=table(codes),lengths=[];
   while(lengths.length<literalCount+distanceCount){const value=symbol(codeTree);if(value<16)lengths.push(value);else{if(value===16&&!lengths.length)fail('Invalid PNG compression repeat.');const n=value===16?bits(2)+3:value===17?bits(3)+3:bits(7)+11,repeated=value===16?lengths.at(-1):0;if(lengths.length+n>literalCount+distanceCount)fail('Invalid PNG compression repeat.');for(let i=0;i<n;i++)lengths.push(repeated);}}
   if(!lengths[256])fail('PNG compression has no end marker.');literals=table(lengths.slice(0,literalCount));distances=table(lengths.slice(literalCount));
  }
  for(;;){const value=symbol(literals);if(value<256){add(1);continue;}if(value===256)break;if(value>285)fail('Invalid PNG length.');const n=value-257,length=lengthBase[n]+bits(lengthExtra[n]),distanceSymbol=symbol(distances);if(distanceSymbol>29)fail('Invalid PNG distance.');const distance=distanceBase[distanceSymbol]+bits(distanceExtra[distanceSymbol]);if(distance>written)fail('PNG compression refers outside the decoded image.');add(length);}
 }
 if(written!==expected||Math.ceil(position/8)!==data.length)fail('PNG pixel length does not match its dimensions.');
}
export function decodeReferenceUpload(input){
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Choose a reference image.');
 const encoded=input.png,max=REFERENCE_UPLOAD_LIMITS.bytes;if(typeof encoded!=='string'||!encoded.length||encoded.length>Math.ceil(max/3)*4||encoded.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded))fail('Provide a PNG reference of at most 20 MiB.');
 let raw;try{raw=atob(encoded);}catch{fail('Invalid PNG base64.');}if(raw.length>max)fail('The normalized reference exceeds 20 MiB.');const buffer=Uint8Array.from(raw,c=>c.charCodeAt(0));
 if(buffer.length<57||buffer.subarray(0,8).join(',')!=='137,80,78,71,13,10,26,10')fail('The reference is not a PNG image.');
 const view=new DataView(buffer.buffer),idat=[];let offset=8,width=0,height=0,channels=0,ended=false,seenData=false,dataEnded=false,chunks=0,compressedSize=0;
 while(offset<buffer.length){if(++chunks>4096||offset+12>buffer.length)fail('Invalid PNG chunk structure.');const length=view.getUint32(offset),end=offset+12+length;if(end>buffer.length)fail('Truncated PNG chunk.');const type=String.fromCharCode(...buffer.subarray(offset+4,offset+8));if(!/^[A-Za-z]{4}$/.test(type)||crc(buffer.subarray(offset+4,offset+8+length))!==view.getUint32(offset+8+length))fail('PNG chunk checksum is invalid.');
  if(!width&&type!=='IHDR')fail('PNG must begin with its image header.');
  if(type==='IHDR'){if(width||length!==13)fail('Invalid PNG image header.');width=view.getUint32(offset+8);height=view.getUint32(offset+12);const depth=buffer[offset+16],color=buffer[offset+17];if(!width||!height||width>4096||height>4096||width*height>REFERENCE_UPLOAD_LIMITS.pixels)fail('Normalize the reference to at most 4096 pixels per edge and 16 million pixels.');if(depth!==8||![2,6].includes(color)||buffer[offset+18]||buffer[offset+19]||buffer[offset+20])fail('Use a normalized 8-bit RGB or RGBA PNG.');channels=color===2?3:4;}
  else if(type==='IDAT'){if(dataEnded)fail('PNG image data must be contiguous.');seenData=true;compressedSize+=length;idat.push(buffer.subarray(offset+8,offset+8+length));}
  else if(type==='IEND'){if(length||!seenData||end!==buffer.length)fail('Invalid PNG end marker.');ended=true;offset=end;break;}
  else{if(seenData)dataEnded=true;if(type==='PLTE'){if(seenData||!length||length%3||length>768)fail('Invalid PNG palette.');}else if((type.charCodeAt(0)&32)===0||['acTL','fcTL','fdAT'].includes(type))fail('Unsupported PNG chunk.');}
  offset=end;
 }
 if(!ended||compressedSize<6)fail('The PNG image is incomplete.');const compressed=new Uint8Array(compressedSize);let cursor=0;for(const chunk of idat){compressed.set(chunk,cursor);cursor+=chunk.length;}
 if((compressed[0]&15)!==8||(compressed[0]>>>4)>7||((compressed[0]<<8)+compressed[1])%31||(compressed[1]&32))fail('Invalid PNG zlib header.');
 const stride=width*channels+1,expected=stride*height;boundedDeflate(compressed.subarray(2,-4),expected);let pixels;try{pixels=unzlibSync(compressed,{out:new Uint8Array(expected)});}catch{fail('The PNG pixels could not be decoded.');}
 if(pixels.length!==expected||adler(pixels)!==new DataView(compressed.buffer).getUint32(compressed.length-4))fail('PNG pixel checksum is invalid.');for(let row=0;row<height;row++)if(pixels[row*stride]>4)fail('Invalid PNG row filter.');
 const sourceWidth=input.sourceWidth,sourceHeight=input.sourceHeight;if(!Number.isInteger(sourceWidth)||!Number.isInteger(sourceHeight)||sourceWidth<1||sourceHeight<1||sourceWidth>65535||sourceHeight>65535||sourceWidth*sourceHeight>REFERENCE_UPLOAD_LIMITS.sourcePixels)fail('Invalid original image dimensions.');
 if(!['image/png','image/jpeg','image/webp'].includes(input.originalType))fail('Choose a PNG, JPEG or WebP source image.');
 if(typeof input.originalName!=='string'||input.originalName.length>1000)fail('Invalid original filename.');const originalName=input.originalName.split(/[\\/]/).at(-1).replace(/[<>:"|?*\x00-\x1f\x7f]/g,' ').trim().slice(0,120)||'reference-image';
 return {buffer,width,height,originalName,originalType:input.originalType,sourceWidth,sourceHeight};
}
