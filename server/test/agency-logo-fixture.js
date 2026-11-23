import { deflateSync } from 'node:zlib';
// Synthetic raster only; no file, customer data, external image or image service is used.
export function syntheticAgencyLogoPng(marker='synthetic agency metadata'){
 const chunk=(name,bytes=Buffer.alloc(0))=>{
  const data=Buffer.concat([Buffer.from(name),bytes]);let crc=0xffffffff;
  for(const byte of data){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
  const out=Buffer.alloc(bytes.length+12);out.writeUInt32BE(bytes.length);data.copy(out,4);out.writeUInt32BE((crc^0xffffffff)>>>0,out.length-4);return out;
 };
 const header=Buffer.alloc(13);header.writeUInt32BE(2);header.writeUInt32BE(2,4);header[8]=8;header[9]=6;
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('tEXt',Buffer.from('description\0'+marker)),chunk('IDAT',deflateSync(Buffer.from([0,10,20,30,40,50,60,70,80,0,90,100,110,120,130,140,150,160]))),chunk('IEND')]);
}
