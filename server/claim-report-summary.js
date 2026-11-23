// A single SQL statement supplies every breakdown from the same authorized set.
const losses=['water','mold','wind','hurricane','fire','other'];
function count(value){
  if(typeof value!=='string'||!/^\d+$/.test(value))throw unavailable();
  const number=Number(value);if(!Number.isSafeInteger(number)||number<0)throw unavailable();return number;
}
function unavailable(){return Object.assign(new Error('The Claim report could not be computed safely.'),{statusCode:503});}
export function projectClaimReportAggregate(row,filters){
  const totalCount=count(row.total),statusCounts=Object.fromEntries(['open','closed'].map(key=>[key,count(row.statuses[key]??'0')])),lossTypeCounts=Object.fromEntries(losses.map(key=>[key,count(row.losses[key]??'0')])),regionCounts=row.regions.map(item=>({region:item.region,count:count(item.count)}));
  for(const values of [Object.values(statusCounts),Object.values(lossTypeCounts),regionCounts.map(item=>item.count)])if(values.reduce((sum,n)=>sum+BigInt(n),0n)!==BigInt(totalCount))throw unavailable();
  return {generatedAt:new Date(row.generatedAt).toISOString(),source:'tenant_api',dateBasis:'created_at_utc',appliedFilters:filters,totalCount,statusCounts,lossTypeCounts,regionCounts};
}
