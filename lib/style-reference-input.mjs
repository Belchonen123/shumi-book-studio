import {Buffer} from 'buffer';
/** Style inputs are local, normalized PNGs. They do not establish cast identity. */
export function styleReferenceData(buffer){
 if(!(buffer instanceof Uint8Array)||buffer.byteLength<33||buffer.byteLength>20*1024*1024)throw new Error('The selected visual style needs its saved PNG reference, at most 20 MiB. No image request was sent.');
 const bytes=Buffer.from(buffer.buffer,buffer.byteOffset,buffer.byteLength),signature=Buffer.from([137,80,78,71,13,10,26,10]);
 if(!bytes.subarray(0,8).equals(signature)||bytes.readUInt32BE(8)!==13||bytes.toString('ascii',12,16)!=='IHDR')throw new Error('The saved visual-style reference is not a valid PNG. No image request was sent.');
 const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);
 if(!width||!height||width>8192||height>8192)throw new Error('The saved visual-style reference has unsupported dimensions. No image request was sent.');
 return {image_url:'data:image/png;base64,'+bytes.toString('base64')};
}
