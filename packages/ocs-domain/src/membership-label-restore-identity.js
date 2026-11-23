const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v),positive=v=>Number.isSafeInteger(v)&&v>0;
export function membershipLabelRestoreIdentity(membershipId,input){
 if(!uuid(membershipId)||!input||![Object.prototype,null].includes(Object.getPrototypeOf(input)))throw TypeError('Invalid membership label restore reference.');
 const d=Object.getOwnPropertyDescriptors(input);if(Reflect.ownKeys(d).length!==2||Reflect.ownKeys(d).some(k=>!['version','historyVersion'].includes(k)||!Object.hasOwn(d[k],'value')||!d[k].enumerable)||!positive(input.version)||input.version>2147483647||!positive(input.historyVersion)||input.historyVersion>999999999)throw TypeError('Invalid membership label restore reference.');
 return Object.freeze({membershipId:membershipId.toLowerCase(),version:input.version,historyVersion:input.historyVersion});
}
