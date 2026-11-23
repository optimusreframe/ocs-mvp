const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
export function claimUpdateWriteIdentity(claimId,input){
 if(!uuid(claimId)||!input||![Object.prototype,null].includes(Object.getPrototypeOf(input)))throw TypeError('Invalid Claim update reference.');
 const d=Object.getOwnPropertyDescriptors(input);if(Reflect.ownKeys(d).length!==2||Reflect.ownKeys(d).some(k=>!['clientId','version'].includes(k)||!Object.hasOwn(d[k],'value')||!d[k].enumerable)||!uuid(input.clientId)||!Number.isSafeInteger(input.version)||input.version<1||input.version>2147483647)throw TypeError('Invalid Claim update reference.');
 return Object.freeze({claimId:claimId.toLowerCase(),clientId:input.clientId.toLowerCase(),version:input.version});
}
