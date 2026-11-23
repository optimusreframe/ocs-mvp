import{assertStaffClaimReadCapability}from'./read-access-denied.js';
// Only Claim-owned consumers use this lease. Standalone Client consumers do not
// acquire a claims.read requirement merely because they use the same writers.
export function createStaffClaimCapabilityClient(client,{current,role,observeSnapshot}){
 if(typeof current!=='function'||!role||typeof client?.readCapabilitiesSnapshot!=='function'||observeSnapshot!==undefined&&typeof observeSnapshot!=='function')throw TypeError('A current Claim capability lease is required.');
 const stale=()=>Object.assign(Error('The Claim or session changed; reopen the Claim.'),{name:'AbortError',status:401});
 return Object.freeze({...client,async readCapabilitiesSnapshot(){if(!current())throw stale();const snapshot=await client.readCapabilitiesSnapshot();if(!current()||snapshot.role!==role)throw stale();if(observeSnapshot)await observeSnapshot(snapshot);if(!current())throw stale();assertStaffClaimReadCapability(snapshot);return snapshot;}});
}
