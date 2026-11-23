const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const states=['open','in_progress','blocked','done','cancelled'];
const fields=['id','eventType','objectType','objectId','result','fromStatus','toStatus','occurredAt'];
const text=(v,max)=>typeof v==='string'&&v.trim().length>0&&v.length<=max;
function record(value,allowed,required=allowed){
 if(!value||typeof value!=='object'||Array.isArray(value)||![Object.prototype,null].includes(Object.getPrototypeOf(value)))return false;
 const keys=Reflect.ownKeys(value);
 return keys.every(k=>typeof k==='string'&&allowed.includes(k)&&Object.hasOwn(Object.getOwnPropertyDescriptor(value,k),'value'))&&required.every(k=>keys.includes(k));
}
function denseArray(value){return Array.isArray(value)&&value.length<=100&&Reflect.ownKeys(value).length===value.length+1&&Array.from({length:value.length},(_,i)=>Object.getOwnPropertyDescriptor(value,String(i))).every(d=>d&&Object.hasOwn(d,'value'));}
export function taskActivityQuery(taskId,options={}){
 if(!uuid.test(taskId||'')||!record(options,['cursor','limit'],[]))throw TypeError('Invalid task activity query.');
 const {cursor=null,limit=25}=options;
 if(!(cursor===null||text(cursor,500))||!Number.isSafeInteger(limit)||limit<1||limit>100)throw TypeError('Invalid task activity query.');
 const query=new URLSearchParams({limit:String(limit)});if(cursor)query.set('cursor',cursor);
 return{path:'/v1/tasks/'+encodeURIComponent(taskId)+'/activity?'+query,limit};
}
export function projectTaskActivityPage(value,taskId,limit=25){
 const validRow=row=>record(row,fields)&&uuid.test(row.id||'')&&text(row.eventType,100)&&row.objectType==='task'&&row.objectId===taskId&&['success','denied','failure'].includes(row.result)
  &&(row.fromStatus===null&&row.toStatus===null||states.includes(row.fromStatus)&&states.includes(row.toStatus)&&row.fromStatus!==row.toStatus)
  &&text(row.occurredAt,40)&&Number.isFinite(Date.parse(row.occurredAt));
 if(!uuid.test(taskId||'')||!Number.isSafeInteger(limit)||limit<1||limit>100||!record(value,['items','nextCursor'])||!denseArray(value.items)||value.items.length>limit
  ||!(value.nextCursor===null||text(value.nextCursor,500))||value.items.length===0&&value.nextCursor!==null||!value.items.every(validRow)||new Set(value.items.map(r=>r.id)).size!==value.items.length)throw Error('Task activity did not pass validation.');
 return Object.freeze({items:Object.freeze(value.items.map(row=>Object.freeze(Object.fromEntries(fields.map(k=>[k,row[k]]))))),nextCursor:value.nextCursor});
}
