import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync, inflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { prepareAgencyLogoPng, AGENCY_LOGO_IMAGE_LIMITS } from './logo-image.js';
import { prepareAgencyLogoImage } from './logo-image-isolated.js';
const signature=Buffer.from('89504e470d0a1a0a','hex');
function chunk(name,data=Buffer.alloc(0)) {
 const t=Buffer.from(name);let crc=0xffffffff;
 for(const byte of Buffer.concat([t,data])){crc^=byte;for(let k=0;k<8;k++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
 const out=Buffer.alloc(data.length+12);out.writeUInt32BE(data.length);t.copy(out,4);data.copy(out,8);out.writeUInt32BE((crc^0xffffffff)>>>0,out.length-4);return out;
}
function png({width=2,height=2,color=6,depth=8,interlace=0,rows=Buffer.from([0,10,20,30,40,50,60,70,80,0,90,100,110,120,130,140,150,160]),before=[],after=[],compressed,tail=Buffer.alloc(0)}={}) {
 const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=depth;header[9]=color;header[12]=interlace;
 return Buffer.concat([signature,chunk('IHDR',header),...before,chunk('IDAT',compressed??deflateSync(rows)),...after,chunk('IEND'),tail]);
}
function decode(bytes){let i=8,out;const names=[];while(i<bytes.length){const size=bytes.readUInt32BE(i),name=bytes.toString('ascii',i+4,i+8);names.push(name);if(name==='IDAT')out=inflateSync(bytes.subarray(i+8,i+8+size));i+=size+12;}return{names,rows:out};}
const rejection=(bytes,code)=>assert.throws(()=>prepareAgencyLogoPng(bytes),e=>e.code===code&&!e.message.includes('private'));
test('canonical PNG retains exact RGBA pixels, removes text/EXIF/profile and preserves caller bytes',()=>{
 const original=png({before:[chunk('tEXt',Buffer.from('private\0synthetic-name')),chunk('eXIf',Buffer.from('synthetic location')),chunk('iCCP',Buffer.from('profile'))]});const copy=Buffer.from(original),r=prepareAgencyLogoPng(original);
 assert.deepEqual(original,copy);assert.deepEqual(decode(r.bytes).names,['IHDR','IDAT','IEND']);assert.deepEqual(decode(r.bytes).rows,decode(png()).rows);assert.equal(r.width,2);assert.equal(r.height,2);assert.equal(r.mediaType,'image/png');assert.equal(r.byteSize,r.bytes.length);assert.equal(r.sha256,createHash('sha256').update(r.bytes).digest('hex'));assert.equal(r.bytes.includes(Buffer.from('private')),false);assert.ok(Object.isFrozen(r));assert.deepEqual(prepareAgencyLogoPng(r.bytes).bytes,r.bytes);
});
for(let filter=0;filter<=4;filter++)test(`filter ${filter} preserves known RGB rows and pixel transparency contract`,()=>{
 const pixels=[[12,34,56,78,90,123],[210,190,170,150,130,110]],raw=[];
 for(let y=0;y<2;y++){raw.push(filter);for(let x=0;x<6;x++){const a=x>=3?pixels[y][x-3]:0,b=y?pixels[y-1][x]:0,c=y&&x>=3?pixels[y-1][x-3]:0;let predictor=0;if(filter===1)predictor=a;if(filter===2)predictor=b;if(filter===3)predictor=Math.floor((a+b)/2);if(filter===4){const p=a+b-c;const candidates=[a,b,c];predictor=candidates.reduce((best,v)=>Math.abs(p-v)<Math.abs(p-best)?v:best,a);}raw.push((pixels[y][x]-predictor+256)%256);}}
 const r=prepareAgencyLogoPng(png({color:2,rows:Buffer.from(raw)}));assert.deepEqual([...decode(r.bytes).rows],[0,...pixels[0],0,...pixels[1]]);
});
test('CRC corruption, truncation, trailing bytes, duplicate IHDR and missing IEND fail closed',()=>{
 const good=png(),bad=Buffer.from(good);bad[29]^=1;for(const bytes of [bad,good.subarray(0,-1),Buffer.concat([good,Buffer.from('private')]),Buffer.concat([good.subarray(0,33),good.subarray(8)]),good.subarray(0,-12)])rejection(bytes,'LOGO_IMAGE_INVALID');
});
test('unsupported MIME payload, profiles, animation, hidden transparency and critical chunks are rejected',()=>{
 for(const bytes of [Buffer.from('<svg>private</svg>'),Buffer.from('RIFF1234WEBP'),Buffer.from([255,216,255])])rejection(bytes,'LOGO_IMAGE_UNSUPPORTED');
 for(const bytes of [png({color:3}),png({depth:16}),png({interlace:1}),png({before:[chunk('acTL',Buffer.alloc(8))]}),png({after:[chunk('fdAT')]}),png({before:[chunk('tRNS')]}),png({before:[chunk('ABCD')]})])rejection(bytes,'LOGO_IMAGE_UNSUPPORTED');
});
test('size and dimension limits reject input before inflation',()=>{
 for(const bytes of [Buffer.alloc(0),Buffer.alloc(AGENCY_LOGO_IMAGE_LIMITS.bytes+1),png({width:0}),png({width:1025}),png({height:1025})])rejection(bytes,'LOGO_IMAGE_LIMIT');assert.throws(()=>prepareAgencyLogoPng({bytes:png()}),e=>e.code==='LOGO_IMAGE_INPUT');
});
test('inflation bomb, short rows, invalid filters and concatenated zlib streams are rejected',()=>{
 for(const bytes of [png({compressed:deflateSync(Buffer.alloc(1024*1024))}),png({rows:Buffer.alloc(17)}),png({rows:Buffer.from([5,...Buffer.alloc(17)])}),png({compressed:Buffer.concat([deflateSync(Buffer.alloc(18)),deflateSync(Buffer.from('private'))])})])rejection(bytes,'LOGO_IMAGE_INVALID');
});
test('IDAT must be consecutive and chunk reserved byte is checked',()=>{
 const p=png(),header=p.subarray(0,33),compressed=deflateSync(Buffer.alloc(18));
 rejection(Buffer.concat([header,chunk('IDAT',compressed.subarray(0,3)),chunk('tEXt'),chunk('IDAT',compressed.subarray(3)),chunk('IEND')]),'LOGO_IMAGE_INVALID');rejection(png({before:[chunk('texT')]}),'LOGO_IMAGE_INVALID');
});
test('split consecutive IDAT normalizes to the same canonical image',()=>{
 const base=png(),compressed=deflateSync(decode(base).rows),parts=Buffer.concat([base.subarray(0,33),chunk('IDAT',compressed.subarray(0,4)),chunk('IDAT',compressed.subarray(4)),chunk('IEND')]);assert.deepEqual(prepareAgencyLogoPng(parts).bytes,prepareAgencyLogoPng(base).bytes);
});
test('isolated worker matches direct normalization without detaching or mutating caller',async()=>{
 const input=png(),copy=Buffer.from(input),r=await prepareAgencyLogoImage(input);assert.deepEqual(r.bytes,prepareAgencyLogoPng(input).bytes);assert.deepEqual(input,copy);assert.ok(Buffer.isBuffer(r.bytes));assert.ok(Object.isFrozen(r));
});
test('isolated malformed data exposes stable failure codes without content',async()=>{
 await assert.rejects(prepareAgencyLogoImage(Buffer.from('private-unsupported')),e=>e.code==='LOGO_IMAGE_UNSUPPORTED'&&!e.message.includes('private'));
});
test('isolated abort before dispatch, active abort, deadline and concurrency recover slots',async()=>{
 const before=new AbortController();before.abort();await assert.rejects(prepareAgencyLogoImage(png(),{signal:before.signal}),e=>e.code==='LOGO_IMAGE_ABORTED');
 const active=new AbortController(),a=prepareAgencyLogoImage(png(),{signal:active.signal});active.abort();await assert.rejects(a,e=>e.code==='LOGO_IMAGE_ABORTED');
 await assert.rejects(prepareAgencyLogoImage(png(),{timeoutMs:1}),e=>e.code==='LOGO_IMAGE_TIMEOUT');
 const first=prepareAgencyLogoImage(png()),second=prepareAgencyLogoImage(png());await assert.rejects(prepareAgencyLogoImage(png()),e=>e.code==='LOGO_IMAGE_BUSY');assert.equal((await first).width,2);assert.equal((await second).width,2);assert.equal((await prepareAgencyLogoImage(png())).width,2);
});
test('worker configuration rejects invalid time/signal options',async()=>{
 for(const options of [{timeoutMs:0},{timeoutMs:5001},{timeoutMs:1.2},{signal:{}}])await assert.rejects(prepareAgencyLogoImage(png(),options),e=>e.code==='LOGO_IMAGE_INPUT');
});
test('canonical PNG is decoded by the existing pdf-lib raster decoder with exact independent RGBA pixels',async()=>{
 const {PNG}=await import('pdf-lib/cjs/utils/png.js');let seed=2322;
 for(let sample=0;sample<64;sample++){
  const width=1+sample%17,height=1+sample%11,rgba=Buffer.alloc(width*height*4),rows=Buffer.alloc((width*4+1)*height);
  for(let i=0;i<rgba.length;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;rgba[i]=seed>>>24;}
  for(let y=0;y<height;y++)rgba.copy(rows,y*(width*4+1)+1,y*width*4,(y+1)*width*4);
  const canonical=prepareAgencyLogoPng(png({width,height,rows})),decoded=PNG.load(canonical.bytes),recovered=Buffer.alloc(rgba.length);
  for(let i=0;i<width*height;i++){recovered[i*4]=decoded.rgbChannel[i*3];recovered[i*4+1]=decoded.rgbChannel[i*3+1];recovered[i*4+2]=decoded.rgbChannel[i*3+2];recovered[i*4+3]=decoded.alphaChannel?.[i]??255;}
  assert.equal(decoded.width,width);assert.equal(decoded.height,height);assert.deepEqual(recovered,rgba);
 }
});
test('normalizer respects an offset input view and never mutates adjacent bytes',()=>{
 const image=png(),parent=Buffer.concat([Buffer.from('private-prefix'),image,Buffer.from('private-suffix')]),before=Buffer.from(parent),view=new Uint8Array(parent.buffer,parent.byteOffset+14,image.length);
 assert.deepEqual(prepareAgencyLogoPng(view).bytes,prepareAgencyLogoPng(image).bytes);assert.deepEqual(parent,before);
});
test('highly compressed filtered source cannot produce an oversized public candidate',()=>{
 const width=512,height=512,stride=width*3,rows=Buffer.alloc((stride+1)*height);let seed=2322;
 for(let y=0;y<height;y++){rows[y*(stride+1)]=2;for(let x=0;x<stride;x++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;rows[y*(stride+1)+1+x]=(seed>>>30)&1;}}
 const input=png({width,height,color:2,rows});assert.ok(input.length<=AGENCY_LOGO_IMAGE_LIMITS.bytes);rejection(input,'LOGO_IMAGE_LIMIT');
});
