const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const clientAssetId=v=>typeof v==='string'&&uuid.test(v);
export const closedAssetObject=(v,required,optional=[])=>Boolean(v&&typeof v==='object'&&[Object.prototype,null].includes(Object.getPrototypeOf(v))&&required.every(k=>Object.hasOwn(v,k))&&Reflect.ownKeys(v).every(k=>typeof k==='string'&&[...required,...optional].includes(k)&&Object.hasOwn(Object.getOwnPropertyDescriptor(v,k),'value')));
const text=(v,n)=>typeof v==='string'&&v.trim().length>0&&v.length<=n,date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+'T00:00:00Z'))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
export function clientAssetScope(clientId,entity,kind='create',targetId=null,version=null,key=null){if(!clientAssetId(clientId)||!['property','policy'].includes(entity)||!['create','update'].includes(kind)||!(kind==='create'?targetId===null&&version===null:clientAssetId(targetId)&&Number.isInteger(version)&&version>=1&&version<=2147483647)||key!==null&&(typeof key!=='string'||key.length<16||key.length>128))throw TypeError('Invalid client asset intent scope.')}
export function clientAssetFields(entity,kind,fields){
 if(!['property','policy'].includes(entity)||!['create','update'].includes(kind))throw TypeError('Invalid client asset operation.');
 if(entity==='policy'&&kind==='update'&&closedAssetObject(fields,['carrierId','carrierVersion','carrierName'])){
   if(!clientAssetId(fields.carrierId)||!Number.isInteger(fields.carrierVersion)||fields.carrierVersion<1||fields.carrierVersion>2147483647||!text(fields.carrierName,120))throw TypeError('Invalid Policy Carrier selection.');
   return Object.freeze({carrierId:fields.carrierId,carrierVersion:fields.carrierVersion,carrierName:fields.carrierName});
 }
 if(kind==='update'&&closedAssetObject(fields,['status'])){
   if(!['active','archived'].includes(fields.status))throw TypeError('Invalid asset status.');
   return Object.freeze({status:fields.status});
 }
 const editable=entity==='property'?['addressLine1','city','region','postalCode']:['effectiveDate','expirationDate'];
 if(kind==='update'&&closedAssetObject(fields,[],editable)&&Object.keys(fields).length){
   const result={};
   for(const field of Object.keys(fields)){
     const value=fields[field];
     if(entity==='property'){
       if(!text(value,{addressLine1:200,city:100,region:2,postalCode:16}[field])||field==='region'&&!/^[A-Z]{2}$/.test(value))throw TypeError('Invalid property fields.');
       result[field]=value.trim();
     }else{
       if(!(field==='expirationDate'&&value===null)&&!date(value))throw TypeError('Invalid policy dates.');
       result[field]=value;
     }
   }
   if(result.expirationDate&&result.effectiveDate&&result.expirationDate<result.effectiveDate)throw TypeError('Invalid policy dates.');
   return Object.freeze(result);
 }
 const required=entity==='property'?['addressLine1','city','region','postalCode']:['carrierName','effectiveDate',...(kind==='create'?['propertyId','policyNumber']:[])];if(kind==='update')required.push('status');
 if(!closedAssetObject(fields,required,entity==='policy'?['carrierId','carrierVersion','expirationDate',...(kind==='update'?['policyNumber']:[])]:[]))throw TypeError('Invalid client asset fields.');let body;
 if(entity==='property'){if(!text(fields.addressLine1,200)||!text(fields.city,100)||!/^[A-Z]{2}$/.test(fields.region||'')||!text(fields.postalCode,16))throw TypeError('Invalid property fields.');body={addressLine1:fields.addressLine1.trim(),city:fields.city.trim(),region:fields.region,postalCode:fields.postalCode.trim()}}
 else{if(!text(fields.carrierName,120)||!date(fields.effectiveDate)||!(fields.expirationDate===undefined||fields.expirationDate===''||fields.expirationDate===null||date(fields.expirationDate))||fields.expirationDate&&fields.expirationDate<fields.effectiveDate||kind==='create'&&!clientAssetId(fields.propertyId)||kind==='create'&&!text(fields.policyNumber,100)||Object.hasOwn(fields,'policyNumber')&&fields.policyNumber!==''&&!text(fields.policyNumber,100))throw TypeError('Invalid policy fields.');body={carrierName:fields.carrierName.trim(),effectiveDate:fields.effectiveDate,...(fields.expirationDate?{expirationDate:fields.expirationDate}:kind==='update'?{expirationDate:null}:{})};if(kind==='create')body.propertyId=fields.propertyId;if(kind==='create'||fields.policyNumber)body.policyNumber=fields.policyNumber.trim()}
 if(entity==='policy'&&(Object.hasOwn(fields,'carrierId')||Object.hasOwn(fields,'carrierVersion'))){if(!Object.hasOwn(fields,'carrierId')||!Object.hasOwn(fields,'carrierVersion')||!(fields.carrierId===null&&fields.carrierVersion===null||clientAssetId(fields.carrierId)&&Number.isInteger(fields.carrierVersion)&&fields.carrierVersion>=1&&fields.carrierVersion<=2147483647))throw TypeError('Invalid Policy Carrier selection.');body.carrierId=fields.carrierId;body.carrierVersion=fields.carrierVersion;}
 if(kind==='update'){if(!['active','archived'].includes(fields.status))throw TypeError('Invalid asset status.');body.status=fields.status}return Object.freeze(body);
}
export function projectClientAsset(row,clientId,entity,id=null){
 const keys=['id','clientId',...(entity==='property'?['addressLine1','city','region','postalCode']:['propertyId','carrierName','effectiveDate','expirationDate']),'status','version','createdAt','updatedAt'];
 if(!['property','policy'].includes(entity)||!closedAssetObject(row,keys)||!clientAssetId(row.id)||id!==null&&row.id!==id||row.clientId!==clientId||!['active','archived'].includes(row.status)||!Number.isInteger(row.version)||row.version<1||!['createdAt','updatedAt'].every(k=>typeof row[k]==='string'&&Number.isFinite(Date.parse(row[k])))||!(entity==='property'?text(row.addressLine1,200)&&text(row.city,100)&&/^[A-Z]{2}$/.test(row.region)&&text(row.postalCode,16):clientAssetId(row.propertyId)&&text(row.carrierName,120)&&date(row.effectiveDate)&&(row.expirationDate===null||date(row.expirationDate)&&row.expirationDate>=row.effectiveDate)))throw Error('Invalid client asset record.');return Object.freeze(Object.fromEntries(keys.map(k=>[k,row[k]])));
}
export function projectClientAssetHistory(page,clientId,entity,assetId){
 clientAssetScope(clientId,entity);if(!clientAssetId(assetId)||!closedAssetObject(page,['clientId','entity','assetId','items','nextCursor'])||page.clientId!==clientId||page.entity!==entity||page.assetId!==assetId||!Array.isArray(page.items)||page.items.length>100||!(page.nextCursor===null||typeof page.nextCursor==='string'&&page.nextCursor.length>0&&page.nextCursor.length<=500))throw Error('Invalid client asset history page.');
 const fields=entity==='property'?['addressLine1','city','region','postalCode','status']:['propertyId','carrierName','carrierId','carrierVersion','effectiveDate','expirationDate','status'];const ids=new Set();
 const items=page.items.map(row=>{if(!closedAssetObject(row,['id','eventType','result','occurredAt','changedFields'])||!clientAssetId(row.id)||ids.has(row.id)||!['created','updated','archived','deleted','restored'].some(action=>row.eventType===entity+'.'+action)||!['success','denied','failure'].includes(row.result)||typeof row.occurredAt!=='string'||!Number.isFinite(Date.parse(row.occurredAt))||!Array.isArray(row.changedFields)||new Set(row.changedFields).size!==row.changedFields.length||row.changedFields.some(key=>!fields.includes(key)))throw Error('Invalid client asset history event.');ids.add(row.id);return Object.freeze({...row,changedFields:Object.freeze([...row.changedFields])});});return Object.freeze({clientId,entity,assetId,items:Object.freeze(items),nextCursor:page.nextCursor});
}
export function projectPolicyCarrierLink(row,clientId,policyId){
 const keys=['clientId','policyId','policyVersion','carrierId','carrierVersion','carrierName','currentCarrierStatus','currentCarrierVersion'];
 if(!closedAssetObject(row,keys)||row.clientId!==clientId||row.policyId!==policyId||!clientAssetId(policyId)||!Number.isInteger(row.policyVersion)||row.policyVersion<1||!text(row.carrierName,120)||!(row.carrierId===null?row.carrierVersion===null&&row.currentCarrierStatus===null&&row.currentCarrierVersion===null:clientAssetId(row.carrierId)&&Number.isInteger(row.carrierVersion)&&row.carrierVersion>=1&&['active','archived'].includes(row.currentCarrierStatus)&&Number.isInteger(row.currentCarrierVersion)&&row.currentCarrierVersion>=row.carrierVersion))throw Error('Invalid Policy Carrier link.');return Object.freeze({...row});
}
export function createStaffClientAssetSdk({read,write}){const base=entity=>entity==='property'?'/v1/properties':'/v1/policies';return Object.freeze({
 async carrierLink(clientId,policyId){clientAssetScope(clientId,'policy');if(!clientAssetId(policyId))throw TypeError('Invalid Policy identity.');return projectPolicyCarrierLink(await read('/v1/policies/'+encodeURIComponent(policyId)+'/carrier-link'),clientId,policyId)},
 async history(clientId,entity,assetId,{cursor=null,limit=25}={}){clientAssetScope(clientId,entity);if(!clientAssetId(assetId)||!Number.isInteger(limit)||limit<1||limit>100||!(cursor===null||typeof cursor==='string'&&cursor.length>0&&cursor.length<=500))throw TypeError('Invalid client asset history query.');const query=new URLSearchParams({limit:String(limit),...(cursor?{cursor}:{})});return projectClientAssetHistory(await read('/v1/clients/'+encodeURIComponent(clientId)+'/assets/'+entity+'/'+encodeURIComponent(assetId)+'/history?'+query),clientId,entity,assetId)},
 async read(clientId,entity,id){clientAssetScope(clientId,entity);if(!clientAssetId(id))throw TypeError('Invalid asset ID.');return projectClientAsset(await read(base(entity)+'/'+encodeURIComponent(id)),clientId,entity,id)},
 async write(clientId,entity,kind,targetId,version,fields,key){clientAssetScope(clientId,entity,kind,targetId,version,key);if(typeof key!=='string')throw TypeError('A write key is required.');const body=clientAssetFields(entity,kind,fields),result=await write(base(entity)+(kind==='update'?'/'+encodeURIComponent(targetId):''),{method:kind==='create'?'POST':'PATCH',headers:{'idempotency-key':key,...(kind==='update'?{'if-match':'"'+version+'"'}:{})},body:kind==='create'?{clientId,...body}:body,entity});const record=projectClientAsset(result,clientId,entity,targetId);if(entity==='policy'&&kind==='create'&&record.propertyId!==body.propertyId)throw Error('Invalid asset parent.');return record},
 async intent(clientId,entity,kind,targetId,version,key,mode='read'){clientAssetScope(clientId,entity,kind,targetId,version,key);if(typeof key!=='string')throw TypeError('A write key is required.');if(!['read','fence'].includes(mode))throw TypeError('Invalid asset recovery mode.');const input={entity,kind,...(kind==='update'?{targetId,version}:{})},path='/v1/clients/'+encodeURIComponent(clientId)+'/asset-write-intent',headers={'idempotency-key':key};const row=mode==='read'?await read(path+'?'+new URLSearchParams(input),headers):await write(path+'/cancel',{method:'POST',headers,body:input,entity:'client-asset'}),keys=['clientId','entity','kind','targetId','version','state','recordId'];if(!closedAssetObject(row,keys)||row.clientId!==clientId||row.entity!==entity||row.kind!==kind||row.targetId!==targetId||row.version!==version||!['unknown','legacy','committed','cancelled'].includes(row.state)||!(row.state==='committed'?clientAssetId(row.recordId)&&(kind==='create'||row.recordId===targetId):row.recordId===null))throw Error('Invalid client asset outcome.');return Object.freeze(Object.fromEntries(keys.map(k=>[k,row[k]])))}
})}
