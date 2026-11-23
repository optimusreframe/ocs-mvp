// Private, in-memory review copy. Render returned strings with textContent only.
export function staffPolicyApplySummary(draft,targets,payload,lang='es'){
 const en=lang==='en',text=(a,b)=>en?a:b,lines=[];
 const names={client:text('Client','Cliente'),property:text('Property','Propiedad'),policy:text('Policy','Póliza'),mortgage:text('Mortgage','Hipoteca'),claim:'Claim'};
 const rows={client:[targets.client],property:targets.properties,policy:targets.policies,mortgage:targets.mortgages,claim:targets.claims};
 const label=(group,row)=>group==='property'?`${row.addressLine1} · ${row.city}, ${row.region}`:group==='policy'?row.carrierName:group==='mortgage'?row.lenderName:group==='claim'?row.lossType:text('Current client','Cliente actual');
 const groups=['client','property','policy','mortgage','claim'].filter(group=>draft.acceptedFields.some(path=>path.startsWith(group+'.')));
 for(const group of groups){const creating=payload['create'+group[0].toUpperCase()+group.slice(1)]===true;
  if(creating)lines.push(text('Create ','Crear ')+names[group]+text(' with approved fields.',' con los campos aprobados.'));
  else{const id=group==='client'?targets.client.id:payload[group+'Id'],row=rows[group]?.find(row=>row.id===id);lines.push(text('Update ','Actualizar ')+names[group]+': '+(row?label(group,row):text('Unavailable record','Registro no disponible'))+' · '+text('reference ','referencia ')+id)}
 }
 for(const group of ['property','policy']){if(groups.includes(group)||!payload[group+'Id'])continue;const row=rows[group].find(row=>row.id===payload[group+'Id']);lines.push(text('Linked ','Vínculo de ')+names[group]+': '+(row?label(group,row):text('Unavailable record','Registro no disponible'))+' · '+text('reference ','referencia ')+payload[group+'Id'])}
 if(payload.createClaim){for(const id of payload.claimPolicyholderIds??[]){const row=targets.policyholders.find(row=>row.id===id);lines.push(text('Link policyholder: ','Vincular titular: ')+(row?.displayName??text('Unavailable policyholder','Titular no disponible'))+' · '+text('reference ','referencia ')+id)}lines.push(text('Published workflow version ','Versión del workflow publicado ')+payload.workflowVersion+text(' · initial stage ',' · etapa inicial ')+(targets.workflow?.initialStage??''));lines.push(text('Creates an internal Welcome draft. No message is sent.','Crea un borrador interno de bienvenida. No se envía ningún mensaje.'))}
 if(draft.acceptedFields.includes('policy.carrierName')){if(Object.hasOwn(payload,'carrierId'))lines.push(payload.carrierId===null?text('No catalog link: explicitly unlink with the approved name.','Sin vínculo de catálogo: desvincular explícitamente con el nombre aprobado.'):text('Carrier snapshot: ','Instantánea de aseguradora: ')+draft.candidates.policy.carrierName.value+' · '+text('reference ','referencia ')+payload.carrierId+' · v'+payload.carrierVersion);else lines.push(text('Keep the current Carrier link, or create without a catalog link. No identity is inferred from the approved name.','Conservar el vínculo de aseguradora o crear sin vínculo de catálogo. El nombre aprobado no determina una identidad.'));}
 return lines;
}
