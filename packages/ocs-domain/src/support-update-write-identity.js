const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
export function supportUpdateWriteIdentity(ticketId,input){
 if(!uuid(ticketId)||!input||![Object.prototype,null].includes(Object.getPrototypeOf(input)))throw TypeError('Invalid Support update reference.');
 const d=Object.getOwnPropertyDescriptors(input);if(Reflect.ownKeys(d).length!==2||Reflect.ownKeys(d).some(k=>!['version','assign'].includes(k)||!Object.hasOwn(d[k],'value')||!d[k].enumerable)||!Number.isSafeInteger(input.version)||input.version<1||input.version>2147483647||typeof input.assign!=='boolean')throw TypeError('Invalid Support update reference.');
 return Object.freeze({ticketId:ticketId.toLowerCase(),version:input.version,assign:input.assign});
}
