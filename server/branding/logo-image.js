import { createHash } from 'node:crypto';
import { deflateSync, inflateSync } from 'node:zlib';

export const AGENCY_LOGO_IMAGE_PROFILE = 'ocs-agency-logo-static-png-v1';
export const AGENCY_LOGO_IMAGE_LIMITS = Object.freeze({ bytes: 256 * 1024, dimension: 1024, pixels: 1024 * 1024 });
export class AgencyLogoImageError extends Error {
  constructor(code) { super('Agency logo image could not be prepared.'); this.code = code; }
}
const fail = code => { throw new AgencyLogoImageError(code); };
const signature = Buffer.from([137,80,78,71,13,10,26,10]);
const table = Uint32Array.from({ length: 256 }, (_, index) => {
  let n = index;
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc(bytes) { let n = 0xffffffff; for (const byte of bytes) n = table[(n ^ byte) & 255] ^ (n >>> 8); return (n ^ 0xffffffff) >>> 0; }
function chunk(type, bytes) {
  const out = Buffer.alloc(bytes.length + 12); out.writeUInt32BE(bytes.length); out.write(type, 4, 4, 'ascii'); bytes.copy(out, 8);
  out.writeUInt32BE(crc(out.subarray(4, -4)), out.length - 4); return out;
}
export function copyAgencyLogoImageInput(bytes) {
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) fail('LOGO_IMAGE_INPUT');
  if (!bytes.byteLength || bytes.byteLength > AGENCY_LOGO_IMAGE_LIMITS.bytes) fail('LOGO_IMAGE_LIMIT');
  const copy=Buffer.allocUnsafeSlow(bytes.byteLength);copy.set(bytes);return copy;
}
const paeth = (a,b,c) => { const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c); return pa<=pb && pa<=pc ? a : pb<=pc ? b : c; };
// Structural raster validation/canonicalization only. Never marks an asset clean or publishable.
export function prepareAgencyLogoPng(input) {
  const bytes = copyAgencyLogoImageInput(input); let inflated, pixels;
  try {
    if (!bytes.subarray(0,8).equals(signature)) fail('LOGO_IMAGE_UNSUPPORTED');
    let offset=8,header=null,ended=false,idat=false,idatEnded=false,parts=[],width,height,channels;
    while (offset < bytes.length) {
      if (offset + 12 > bytes.length) fail('LOGO_IMAGE_INVALID');
      const size=bytes.readUInt32BE(offset);
      if (size > bytes.length-offset-12) fail('LOGO_IMAGE_INVALID');
      const type=bytes.toString('ascii',offset+4,offset+8),rawType=bytes.subarray(offset+4,offset+8),data=bytes.subarray(offset+8,offset+8+size);
      if (![...rawType].every(n=>n>=65&&n<=90||n>=97&&n<=122) || rawType[2]&32 || crc(bytes.subarray(offset+4,offset+8+size))!==bytes.readUInt32BE(offset+8+size)) fail('LOGO_IMAGE_INVALID');
      if (!header && type!=='IHDR') fail('LOGO_IMAGE_INVALID');
      if (type==='IHDR') {
        if (header || size!==13) fail('LOGO_IMAGE_INVALID');
        header=Buffer.from(data); width=data.readUInt32BE(0);height=data.readUInt32BE(4);
        if (!width||!height||width>AGENCY_LOGO_IMAGE_LIMITS.dimension||height>AGENCY_LOGO_IMAGE_LIMITS.dimension||width*height>AGENCY_LOGO_IMAGE_LIMITS.pixels) fail('LOGO_IMAGE_LIMIT');
        if (data[8]!==8 || ![2,6].includes(data[9]) || data[10]!==0 || data[11]!==0 || data[12]!==0) fail('LOGO_IMAGE_UNSUPPORTED');
        channels=data[9]===6?4:3;
      } else if (type==='IDAT') {
        if (idatEnded) fail('LOGO_IMAGE_INVALID'); idat=true;parts.push(data);
      } else if (type==='IEND') {
        if (!idat || size!==0 || offset+12!==bytes.length) fail('LOGO_IMAGE_INVALID');ended=true;
      } else {
        if (idat) idatEnded=true;
        if (['acTL','fcTL','fdAT','tRNS'].includes(type) || !(rawType[0]&32)) fail('LOGO_IMAGE_UNSUPPORTED');
        // Ancillary metadata is deliberately discarded, never decoded or reflected.
      }
      offset+=size+12;
    }
    if (!ended || !header) fail('LOGO_IMAGE_INVALID');
    const stride=width*channels,expected=(stride+1)*height,compressed=Buffer.concat(parts);
    let stream;
    try { stream=inflateSync(compressed,{maxOutputLength:expected,info:true}); }
    catch { fail('LOGO_IMAGE_INVALID'); }
    inflated=stream.buffer;
    if (inflated.length!==expected || stream.engine.bytesWritten!==compressed.length) fail('LOGO_IMAGE_INVALID');
    pixels=Buffer.alloc(stride*height);
    for(let y=0;y<height;y++) {
      const filter=inflated[y*(stride+1)];if(filter>4)fail('LOGO_IMAGE_INVALID');
      for(let x=0;x<stride;x++) {
        const i=y*stride+x,a=x>=channels?pixels[i-channels]:0,b=y?pixels[i-stride]:0,c=y&&x>=channels?pixels[i-stride-channels]:0;
        const predictor=filter===0?0:filter===1?a:filter===2?b:filter===3?Math.floor((a+b)/2):paeth(a,b,c);
        pixels[i]=(inflated[y*(stride+1)+1+x]+predictor)&255;
      }
    }
    // No original compressed stream, ancillary metadata, or caller buffer is returned.
    const rows=Buffer.alloc(expected);
    try {
      for(let y=0;y<height;y++)pixels.copy(rows,y*(stride+1)+1,y*stride,(y+1)*stride);
      const canonical=Buffer.concat([signature,chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
      if(canonical.length>AGENCY_LOGO_IMAGE_LIMITS.bytes){canonical.fill(0);fail('LOGO_IMAGE_LIMIT');}
      return Object.freeze({profile:AGENCY_LOGO_IMAGE_PROFILE,mediaType:'image/png',width,height,byteSize:canonical.length,sha256:createHash('sha256').update(canonical).digest('hex'),bytes:canonical});
    } finally { rows.fill(0); }
  } catch(error) { if(error instanceof AgencyLogoImageError)throw error;fail('LOGO_IMAGE_INVALID'); }
  finally { bytes.fill(0);inflated?.fill(0);pixels?.fill(0); }
}
