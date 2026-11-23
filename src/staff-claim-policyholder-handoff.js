export async function reconcileClaimPolicyholderHandoff({client,clientId,values={},holder=null,current}){
 if(!current())return null;
 const prior=structuredClone(values),records={properties:[],policies:[],policyholders:[]};
 const read=async fn=>{if(!current())return null;const row=await fn();return current()?row:null};
 if(prior.propertyId){const row=await read(()=>client.clientAssets().read(clientId,'property',prior.propertyId));if(!current())return null;if(row?.status==='active')records.properties.push(row)}
 const property=records.properties[0];
 if(property&&prior.policyId){const row=await read(()=>client.clientAssets().read(clientId,'policy',prior.policyId));if(!current())return null;if(row?.status==='active'&&row.propertyId===property.id)records.policies.push(row)}
 const ids=[...new Set([...(prior.policyholderIds??[]),...(holder?[holder.id]:[])])];
 for(const id of ids){const row=await read(()=>client.clientPolicyholders().read(clientId,id,current));if(!current())return null;if(row?.status==='active')records.policyholders.push(row)}
 return {values:{...prior,propertyId:property?.id??'',policyId:records.policies[0]?.id??'',region:property?(prior.propertyId===property.id&&/^[A-Z]{2}$/.test(prior.region??'')?prior.region:property.region):'',policyholderIds:records.policyholders.map(row=>row.id)},records};
}
