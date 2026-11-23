import {validateStaffClientView} from '../packages/ocs-domain/src/staff-client-views.js';
import {validateStaffClaimView} from '../packages/ocs-domain/src/staff-claim-views.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const roles=['agency_admin','adjuster','assistant','accounting'];
const equal=(a,b)=>Boolean(a&&b&&['version','key','digest','role','createdAt'].every(k=>a[k]===b[k]));
export async function personalViewDigest(fields){const value=validateStaffClaimView(fields);const bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));return [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');}
export async function personalClientViewDigest(fields){const value=validateStaffClientView(fields);const bytes=await globalThis.crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));return [...new Uint8Array(bytes)].map(v=>v.toString(16).padStart(2,'0')).join('');}
export const createPersonalViewJournal=options=>createJournal(options,'ocs.staff-personal-view-intent.v1:');
export const createPersonalClientViewJournal=options=>createJournal(options,'ocs.staff-personal-client-view-intent.v1:');
export function createSharedViewJournal({entityType,mode='publication',viewId=null,...options}){
 if(!['claim','client'].includes(entityType)||!['publication','grant'].includes(mode)||(mode==='grant'?(typeof viewId!=='string'||!UUID.test(viewId)):viewId!==null))throw new TypeError('A fixed shared intent entity and parent scope are required.');
 const {agencyId,membershipId}=options;if(typeof agencyId!=='string'||typeof membershipId!=='string'||!UUID.test(agencyId)||!UUID.test(membershipId))throw new TypeError('A current shared intent agency and membership are required.');
 return createJournal({...options,agencyId:agencyId.toLowerCase(),membershipId:membershipId.toLowerCase()},'ocs.staff-shared-'+mode+'-intent.v1:'+entityType+':'+(mode==='grant'?viewId.toLowerCase()+':':''));
}
export function createClaimExportJournal({mode,...options}){
 if(!['create','queue','cancel','revoke'].includes(mode))throw TypeError('A fixed export operation is required.');
 const {agencyId,membershipId}=options;if(![agencyId,membershipId].every(v=>typeof v==='string'&&UUID.test(v)))throw TypeError('A verified export identity is required.');
 return createJournal({...options,agencyId:agencyId.toLowerCase(),membershipId:membershipId.toLowerCase()},'ocs.staff-claim-export-'+mode+'-intent.v1:');
}
function createJournal({agencyId,membershipId,role,current,storage=()=>globalThis.sessionStorage,now=Date.now},prefix){
 const key=prefix+agencyId+':'+membershipId;
 const inspect=()=>{if(!current())return {marker:null,error:null};try{
  if(![agencyId,membershipId].every(v=>UUID.test(v??''))||!roles.includes(role))throw Error();
  const store=storage();if(!store||!['getItem','setItem','removeItem'].every(k=>typeof store[k]==='function'))throw Error();
  const raw=store.getItem(key);let marker=null;if(raw!==null){
   if(typeof raw!=='string'||raw.length>512)throw Error();marker=JSON.parse(raw);
   if(!marker||Object.keys(marker).sort().join(',')!=='createdAt,digest,key,role,version'||marker.version!==1||!UUID.test(marker.key??'')||!/^[a-f0-9]{64}$/.test(marker.digest??'')||!roles.includes(marker.role)||!Number.isSafeInteger(marker.createdAt)||marker.createdAt<1||marker.createdAt>now()+300000)throw Error();marker=Object.freeze(marker);
  }
  if(!current()||storage()!==store)throw Error();return {marker,error:null,store};
 }catch{return {marker:null,error:'storage'}}};
 const verify=s=>{if(s.error||!s.store||!current()||storage()!==s.store)throw Error('storage')};
 return Object.freeze({
  read(){const {marker,error}=inspect();return {marker,error};},
  matches(marker){const s=inspect();return !s.error&&equal(s.marker,marker);},
  retain(nonce,digest){const s=inspect();verify(s);if(!UUID.test(nonce??'')||!/^[a-f0-9]{64}$/.test(digest??''))throw Error('storage');
   if(s.marker){if(s.marker.key!==nonce||s.marker.digest!==digest)throw Error('storage');return s.marker;}
   const marker=Object.freeze({version:1,key:nonce,digest,role,createdAt:now()});s.store.setItem(key,JSON.stringify(marker));verify(s);if(!equal(inspect().marker,marker))throw Error('storage');return marker;
  },
  retire(marker){const s=inspect();verify(s);if(!equal(s.marker,marker))throw Error('storage');s.store.removeItem(key);verify(s);if(s.store.getItem(key)!==null||!current())throw Error('storage');}
 });
}
