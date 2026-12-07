export function staffLossTypes(t){
  return {water:t('Agua','Water'),mold:t('Moho','Mold'),wind:t('Viento','Wind'),hurricane:t('Huracán','Hurricane'),fire:t('Incendio','Fire'),other:t('Otro','Other')};
}
export function renderStaffEntryClaimSummary(doc,claim,selectedNumber,t){
  const list = doc.createElement('dl');
  list.dataset.staffClaimSummary = claim.id;
  const summaryFields=[], kinds=staffLossTypes(t);
  function summaryValues(claim){return [
    [t('Expediente seleccionado', 'Selected claim'), selectedNumber ?? claim.id], [t('Cliente', 'Client'), claim.clientName], [t('Tipo de pérdida','Loss type'),(Object.hasOwn(kinds,claim.lossType)?kinds[claim.lossType]:t('Sin especificar','Unspecified'))], [t('Fecha de pérdida', 'Loss date'), claim.lossDate],
    [t('Región', 'Region'), claim.region], [t('Etapa', 'Stage'), claim.stage],
    [t('Estado', 'Status'), claim.status === 'open' ? t('Abierto', 'Open') : t('Cerrado', 'Closed')],
    [t('Versión', 'Version'), claim.version],
  ];}
  for (const [key,value] of summaryValues(claim)) {
    const term = doc.createElement('dt');
    const definition = doc.createElement('dd');
    term.textContent = key;
    definition.textContent = String(value);
    list.append(term, definition);summaryFields.push(definition);
  }
  return {list,update(fresh){summaryValues(fresh).forEach(([,value],i)=>{summaryFields[i].textContent=String(value);});}};
}
