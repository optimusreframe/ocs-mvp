const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v),version=v=>Number.isSafeInteger(v)&&v>0&&v<=2147483647;
export const LICENSE_WRITE_KINDS=Object.freeze(['create','update','restore']);
export function licenseWriteIdentity(kind,membershipId,input={}){
 if(!LICENSE_WRITE_KINDS.includes(kind)||!uuid(membershipId)||!input||![Object.prototype,null].includes(Object.getPrototypeOf(input)))throw TypeError('Invalid license write reference.');
 const descriptors=Object.getOwnPropertyDescriptors(input);if(Reflect.ownKeys(descriptors).some(k=>!['licenseId','version','historyVersion'].includes(k)||!Object.hasOwn(descriptors[k],'value')||!descriptors[k].enumerable))throw TypeError('Invalid license write reference.');
 const id=input.licenseId??null,v=input.version??null,h=input.historyVersion??null;
 if(kind==='create'?(id!==null||v!==null||h!==null):(!uuid(id)||!version(v)||(kind==='restore'?(!version(h)||h>999999999):h!==null)))throw TypeError('Invalid license write reference.');
 return Object.freeze({kind,membershipId:membershipId.toLowerCase(),licenseId:id===null?null:id.toLowerCase(),version:v,historyVersion:h});
}
