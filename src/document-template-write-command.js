import{validateDocumentTemplate,validateDocumentFieldMappings}from'../packages/ocs-domain/src/document-templates.js';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const closed=(v,keys)=>Boolean(v&&typeof v==='object'&&!Array.isArray(v)&&[Object.prototype,null].includes(Object.getPrototypeOf(v))&&Reflect.ownKeys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)&&Object.hasOwn(Object.getOwnPropertyDescriptor(v,k),'value')));
export function templateWriteReference(input){
 if(!closed(input,['kind','targetId','version','key'])||!['create','update'].includes(input.kind)||typeof input.key!=='string'||!uuid.test(input.key)||(input.kind==='create'?input.targetId!==null||input.version!==null:typeof input.targetId!=='string'||!uuid.test(input.targetId)||!Number.isSafeInteger(input.version)||input.version<1||input.version>2147483647))throw TypeError('Invalid template write reference.');
 return Object.freeze({kind:input.kind,targetId:input.targetId,version:input.version,key:input.key});
}
export function prepareTemplateWriteCommand(input){
 if(!closed(input,['kind','targetId','version','key','fields']))throw TypeError('Invalid template write command.');
 const ref=templateWriteReference({kind:input.kind,targetId:input.targetId,version:input.version,key:input.key}),fields=input.fields;
 if(ref.kind==='update'&&closed(fields,['status'])&&fields.status==='archived')return Object.freeze({...ref,fields:Object.freeze({status:'archived'})});
 if(!closed(fields,['name','documentType','content','fieldMappings'])||!['name','documentType','content'].every(k=>typeof fields[k]==='string')||!Array.isArray(fields.fieldMappings)||fields.fieldMappings.length>100||Object.getPrototypeOf(fields.fieldMappings)!==Array.prototype||Reflect.ownKeys(fields.fieldMappings).some(k=>k!=='length'&&!(typeof k==='string'&&/^(0|[1-9][0-9]*)$/.test(k)&&Number(k)<fields.fieldMappings.length)))throw TypeError('Invalid template command fields.');
 for(let i=0;i<fields.fieldMappings.length;i++){const property=Object.getOwnPropertyDescriptor(fields.fieldMappings,String(i));if(!property||!Object.hasOwn(property,'value')||!closed(property.value,['pdfField','sourceField'])||!['pdfField','sourceField'].every(k=>typeof property.value[k]==='string'))throw TypeError('Invalid template command mapping.');}
 const normalized=validateDocumentTemplate(fields),mappings=validateDocumentFieldMappings(fields.fieldMappings);
 return Object.freeze({...ref,fields:Object.freeze({name:normalized.name,documentType:normalized.documentType,content:normalized.content,fieldMappings:Object.freeze(mappings.map(v=>Object.freeze(v)))})});
}
export function projectTemplateWriteIntent(body,input,{cancel=false}={}){
 const ref=templateWriteReference(input);
 if(!closed(body,['kind','targetId','version','state','recordId'])||['kind','targetId','version'].some(k=>body[k]!==ref[k])||!['unknown','legacy','committed','cancelled'].includes(body.state)||(cancel&&!['committed','cancelled'].includes(body.state))||(body.state==='committed'?typeof body.recordId!=='string'||!uuid.test(body.recordId)||ref.kind==='update'&&body.recordId!==ref.targetId:body.recordId!==null))throw Error('Invalid template write intent response.');
 return Object.freeze({...body});
}
