const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
export const CLAIM_COMMAND_WRITE_KINDS=Object.freeze(['assign','transition']);
export function claimCommandWriteIdentity(kind,claimId,input){
 if(!CLAIM_COMMAND_WRITE_KINDS.includes(kind)||!uuid(claimId)||!input||![Object.prototype,null].includes(Object.getPrototypeOf(input)))throw TypeError('Invalid Claim command reference.');
 const d=Object.getOwnPropertyDescriptors(input);if(Reflect.ownKeys(d).length!==3||Reflect.ownKeys(d).some(k=>!['clientId','version','reopen'].includes(k)||!Object.hasOwn(d[k],'value')||!d[k].enumerable)||!uuid(input.clientId)||!Number.isSafeInteger(input.version)||input.version<1||input.version>2147483647||typeof input.reopen!=='boolean'||kind==='assign'&&input.reopen)throw TypeError('Invalid Claim command reference.');
 return Object.freeze({kind,claimId:claimId.toLowerCase(),clientId:input.clientId.toLowerCase(),version:input.version,reopen:input.reopen});
}
