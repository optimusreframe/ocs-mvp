const keyIdPattern=/^[-A-Za-z0-9_]{1,32}$/;

export function parseCursorSigningKeyRing(serialized) {
  if(serialized===undefined||serialized==='')return null;
  try{
    const parsed=JSON.parse(serialized);
    if(!parsed||typeof parsed!=='object'||Array.isArray(parsed)||Object.keys(parsed).sort().join(',')!=='activeKeyId,keys'||!keyIdPattern.test(parsed.activeKeyId)||!parsed.keys||typeof parsed.keys!=='object'||Array.isArray(parsed.keys)||Object.keys(parsed.keys).length<1||Object.keys(parsed.keys).length>8||!Object.hasOwn(parsed.keys,parsed.activeKeyId))throw new Error('invalid');
    const keys=Object.create(null);
    for(const [id,encoded] of Object.entries(parsed.keys)){
      if(!keyIdPattern.test(id)||typeof encoded!=='string'||!/^[A-Za-z0-9_-]+$/.test(encoded))throw new Error('invalid');
      const key=Buffer.from(encoded,'base64url');
      if(key.length<32||key.toString('base64url')!==encoded)throw new Error('invalid');
      keys[id]=key;
    }
    return {activeKeyId:parsed.activeKeyId,keys};
  }catch{
    throw new Error('OCS_CURSOR_SIGNING_KEY_RING must contain an active key ID and a map of base64url keys (at least 32 bytes each).');
  }
}

export function loadCursorSigningKeyRing(environment=process.env) {
  return parseCursorSigningKeyRing(environment.OCS_CURSOR_SIGNING_KEY_RING);
}
