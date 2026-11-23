// Private per-tab correlation, never a payload store or authorization source.
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const roles=['agency_admin','adjuster','assistant','accounting'];
const same=(a,b)=>Boolean(a&&b&&JSON.stringify(a)===JSON.stringify(b));
export async function portalWriteDigest(kind,claimId,requestId,version,body){
 const bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify({kind,claimId,requestId,version,body})));
 return [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
export function createPortalWriteJournal({agencyId,membershipId,role,current,storage=()=>globalThis.sessionStorage,now=Date.now}){
 const key=`ocs.staff-portal-write.v1:${agencyId}:${membershipId}`;
 function inspect(){if(!current())return{marker:null,error:null};try{
  if(![agencyId,membershipId].every(v=>uuid.test(v||''))||!roles.includes(role))throw Error();
  const store=storage();if(!store||!['getItem','setItem','removeItem'].every(k=>typeof store[k]==='function'))throw Error();
  const raw=store.getItem(key);let marker=null;if(raw!==null){
   if(typeof raw!=='string'||raw.length>1024)throw Error();marker=JSON.parse(raw);
   if(!marker||Object.keys(marker).sort().join(',')!=='claimId,createdAt,digest,expectedVersion,key,kind,requestId,role,v'||marker.v!==1||![marker.claimId,marker.requestId,marker.key].every(v=>uuid.test(v||''))||!['update','schedule'].includes(marker.kind)||!Number.isInteger(marker.expectedVersion)||marker.expectedVersion<1||marker.expectedVersion>2147483647||!/^[a-f0-9]{64}$/.test(marker.digest||'')||marker.role!==role||!Number.isSafeInteger(marker.createdAt)||marker.createdAt<1||marker.createdAt>now()+300000)throw Error();marker=Object.freeze(marker);
  }
  if(!current()||storage()!==store)throw Error();return{marker,error:null,store};
 }catch{return{marker:null,error:'storage'}}}
 const verify=s=>{if(s.error||!s.store||!current()||storage()!==s.store)throw Error('storage')};
 return Object.freeze({read(){const{marker,error}=inspect();return{marker,error}},matches(marker){const s=inspect();return!s.error&&same(s.marker,marker)},
  retain({claimId,requestId,kind,expectedVersion,key:nonce,digest}){const s=inspect();verify(s);if(s.marker)throw Error('storage');
   if(![claimId,requestId,nonce].every(v=>uuid.test(v||''))||!['update','schedule'].includes(kind)||!Number.isInteger(expectedVersion)||expectedVersion<1||expectedVersion>2147483647||!/^[a-f0-9]{64}$/.test(digest||''))throw Error('storage');
   const marker=Object.freeze({v:1,claimId,requestId,kind,expectedVersion,key:nonce,digest,role,createdAt:now()});s.store.setItem(key,JSON.stringify(marker));verify(s);if(!same(inspect().marker,marker))throw Error('storage');return marker;
  },
  retire(marker){const s=inspect();verify(s);if(!same(s.marker,marker))throw Error('storage');s.store.removeItem(key);verify(s);if(s.store.getItem(key)!==null||!current())throw Error('storage')}
 });
}
