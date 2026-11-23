const copy={fieldUnavailable:['Campo no disponible','Field unavailable'],noValue:['Sin valor','No value'],yes:['Sí','Yes'],no:['No','No']};
export const claimColumnText=(key,language)=>copy[key]?.[language==='en'?1:0]??'';
export function refreshStaffClaimColumnLabels(root,language){for(const node of root?.querySelectorAll?.('[data-staff-claim-column-copy]')??[]){const key=node.getAttribute('data-staff-claim-column-copy');if(Object.hasOwn(copy,key))node.textContent=claimColumnText(key,language);}}
