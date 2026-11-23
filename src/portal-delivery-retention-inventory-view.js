export async function loadPortalDeliveryRetentionInventory({apiMode,request}){
  if(apiMode){const result=await request('/v1/agency/portal-delivery-retention-inventory?olderThanDays=30');return result.body}
  return {items:[{deliveryMode:'local_capture',status:'simulated',totalCount:4,olderThanCount:1},{deliveryMode:'provider',status:'review_required',totalCount:1,olderThanCount:1}],olderThanDays:30,activeHoldCount:0,previewOnly:true,deletionEnabled:false,externalServices:false};
}

export function renderPortalDeliveryRetentionInventory({inventory,loading,error,apiMode,disabled}){
  const panel=document.createElement('section');panel.className='card retention-policy-card';panel.setAttribute('aria-label','Portal delivery metadata inventory');
  const heading=document.createElement('h3');heading.className='cardtitle';heading.textContent='Portal delivery · conteos agregados';panel.append(heading);
  const notice=document.createElement('p');notice.className='messagepreview';notice.textContent='Solo resume modo, estado y antigüedad, más el volumen de transiciones, revisiones y challenges vinculados. No muestra mensajes, destinatarios, IDs ni comprobantes. Estos conteos no declaran elegibilidad para borrar; no hay eliminación habilitada.';panel.append(notice);
  const refresh=document.createElement('button');refresh.type='button';refresh.className='btn sm';refresh.dataset.portalDeliveryInventory='';refresh.textContent=loading?'Consultando…':'Actualizar conteos · ventana 30 días';refresh.disabled=loading||disabled;panel.append(refresh);
  if(error){const message=document.createElement('p');message.className='smalltxt';message.setAttribute('role','alert');message.textContent=`No se pudo actualizar el inventario: ${error}`;panel.append(message)}
  if(inventory){const summary=document.createElement('p');summary.className='smalltxt';summary.setAttribute('role','status');summary.textContent=`Registros más antiguos de ${inventory.olderThanDays} días · ${inventory.activeHoldCount} hold(s) de clase activa · vista previa únicamente · sin borrado${apiMode?' · API local':' · datos sintéticos del navegador'}.`;panel.append(summary);if(inventory.items.length){const list=document.createElement('ul');list.className='smalltxt';for(const item of inventory.items){const row=document.createElement('li');row.textContent=`${item.deliveryMode} · ${item.status}: ${item.totalCount} intents · ${item.olderThanCount} intents antiguos · evidencia vinculada: ${item.transitionEventCount} transiciones, ${item.reviewEventCount} revisiones, ${item.stepupChallengeCount} challenges`;list.append(row)}panel.append(list)}else{const empty=document.createElement('p');empty.className='smalltxt';empty.textContent='Sin filas de outbox para mostrar.';panel.append(empty)}}
  return panel;
}
