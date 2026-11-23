export function captureStaffPolicyApplySelection(form){const selection={};for(const name of ['propertyId','policyId','mortgageId','claimId','relationPropertyId','claimPolicyId','workflowId'])selection[name]=String(form.elements.namedItem(name)?.value??'');for(const group of ['Property','Policy','Mortgage','Claim'])selection['create'+group]=Boolean(form.elements.namedItem('create'+group)?.checked);const holders=form.elements.namedItem('claimPolicyholderIds');selection.claimPolicyholderIds=holders?Array.from(holders.selectedOptions,o=>o.value):[];const carrier=form.elements.namedItem('policyCarrierSelection');if(carrier)selection.policyCarrierSelection=String(carrier.value??'');return selection;}
export function buildStaffPolicyApplyTargets(draft,targets,selection,carriers=null){
  const payload={clientVersion:targets.client.version};const selectedPropertyIds=new Set();const values={get:name=>selection[name]};
  const createFlag=group=>selection[`create${group[0].toUpperCase()}${group.slice(1)}`]===true;
  for(const group of Object.keys(draft.candidates)){
    if(!draft.acceptedFields.some(path=>path.startsWith(`${group}.`)))continue;
    if(group==='client')continue;
    const creating=createFlag(group);let record,propertyId;
    if(creating){payload[`create${group[0].toUpperCase()}${group.slice(1)}`]=true;continue}
    const id=String(values.get(`${group}Id`)||'');
    if(group==='property'){record=targets.properties.find(item=>item.id===id);propertyId=record?.id}
    else if(group==='policy'){record=targets.policies.find(item=>item.id===id);propertyId=record?.propertyId;payload.policyId=id;payload.policyVersion=record?.version}
    else if(group==='mortgage'){record=targets.mortgages.find(item=>item.id===id);propertyId=record?.propertyId;payload.mortgageId=id;payload.mortgageVersion=record?.version}
    else if(group==='claim'){record=targets.claims.find(item=>item.id===id);propertyId=record?.propertyId;payload.claimId=id;payload.claimVersion=record?.version}
    if(!record){throw Error(`Selecciona un registro existente o habilita la creación de ${group} con todos sus campos requeridos.`)}
    selectedPropertyIds.add(propertyId);
  }
  const createProperty=payload.createProperty===true;const relationPropertyId=String(values.get('relationPropertyId')||'');if(relationPropertyId)selectedPropertyIds.add(relationPropertyId);
  if(createProperty&&[...selectedPropertyIds].length){throw Error('Al crear una propiedad nueva, crea también las relaciones dependientes; no se pueden asociar registros existentes a esa propiedad nueva.')}
  if(selectedPropertyIds.size>1){throw Error('Los destinos seleccionados deben pertenecer a una misma propiedad.')}
  if(selectedPropertyIds.size){const propertyId=[...selectedPropertyIds][0];const property=targets.properties.find(item=>item.id===propertyId);if(!property){throw Error('La propiedad relacionada no está disponible para este rol.')}payload.propertyId=property.id;payload.propertyVersion=property.version}
  const createClaim=payload.createClaim===true;
  if(createClaim){
    const policyId=String(values.get('claimPolicyId')||'');
    if(!payload.createPolicy&&!payload.policyId){const policy=targets.policies.find(item=>item.id===policyId);if(!policy){throw Error('Selecciona una póliza activa o crea la póliza aprobada antes de crear el claim.')}payload.policyId=policy.id;payload.policyVersion=policy.version;selectedPropertyIds.add(policy.propertyId)}
    payload.claimPolicyholderIds=selection.claimPolicyholderIds??[];
    payload.workflowId=String(values.get('workflowId')||'');payload.workflowVersion=targets.workflow?.version;
    if(!payload.claimPolicyholderIds.length||!payload.workflowId||!Number.isSafeInteger(payload.workflowVersion)){throw Error('Crear un claim requiere al menos un policyholder activo y un workflow publicado.')}
    const policy=targets.policies.find(item=>item.id===payload.policyId);if(policy)selectedPropertyIds.add(policy.propertyId);
  }
  if(createProperty&&createClaim&&!payload.createPolicy){throw Error('Para crear un claim sobre una propiedad nueva, crea también una póliza nueva aprobada.')}
  if(!createProperty){
    const chosen=[...selectedPropertyIds];if(chosen.length>1){throw Error('Propiedad seleccionada incompatible con una de las relaciones elegidas.')}
    const propertyId=chosen[0]||'';const property=targets.properties.find(item=>item.id===propertyId);
    const needsProperty=payload.createPolicy||payload.createMortgage||payload.createClaim;
    if(needsProperty&&!property){throw Error('Selecciona una propiedad activa para crear la relación.')}
    if(property){payload.propertyId=property.id;payload.propertyVersion=property.version}
  }
  const choice=selection.policyCarrierSelection;if(choice!==undefined&&choice!==''){
    if(!draft.acceptedFields.includes('policy.carrierName'))throw Error('Seleccionar aseguradora requiere un nombre de póliza aprobado.');
    if(choice==='none'){payload.carrierId=null;payload.carrierVersion=null;}else{const selected=carriers?.items.find(r=>r.id+':'+r.version===choice);if(!selected||selected.status!=='active'||selected.displayName!==draft.candidates.policy?.carrierName?.value)throw Error('Selecciona una versión verificada cuyo nombre coincida con el aprobado; de lo contrario corrige y revisa el borrador.');payload.carrierId=selected.id;payload.carrierVersion=selected.version;}
  }
  return payload;
}
