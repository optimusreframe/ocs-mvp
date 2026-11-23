const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v),version=v=>Number.isSafeInteger(v)&&v>0&&v<=2147483647;
export const INVITATION_WRITE_KINDS=Object.freeze(['create','update','cancel']);
export function invitationDraftWriteIdentity(kind,input={}){
 if(!INVITATION_WRITE_KINDS.includes(kind)||!input||![Object.prototype,null].includes(Object.getPrototypeOf(input)))throw TypeError('Invalid invitation draft reference.');
 const descriptors=Object.getOwnPropertyDescriptors(input);if(Reflect.ownKeys(descriptors).some(k=>!['draftId','version'].includes(k)||!Object.hasOwn(descriptors[k],'value')||!descriptors[k].enumerable))throw TypeError('Invalid invitation draft reference.');
 const id=input.draftId??null,v=input.version??null;if(kind==='create'?(id!==null||v!==null):(!uuid(id)||!version(v)))throw TypeError('Invalid invitation draft reference.');
 return Object.freeze({kind,draftId:id===null?null:id.toLowerCase(),version:v});
}
