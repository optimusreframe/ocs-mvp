const reasonMessages=Object.freeze({
  source_not_tenant_scoped:'Se administra a nivel plataforma porque la fuente no pertenece a una sola agencia.',
  no_safe_terminal_state:'No hay un estado final seguro para estimar candidatos; no se ofrece preview ni borrado.',
  operational_ttl_managed:'La expiración sigue un TTL operativo separado; esta política de agencia no controla ni cambia ese plazo.',
  lineage_requires_manual_review:'El historial conserva relaciones necesarias para recuperación; requiere revisión manual antes de cualquier preview o limpieza.',
  period_not_configured:'Vista previa no disponible · configura plazo y base legal.',
});

export function retentionPreviewReasonMessage(reason){
  return reasonMessages[reason]??'No hay una fuente segura para esta vista previa.';
}

export function retentionPreviewStatusMessage(preview,{apiMode=false}={}){
  if(!preview||typeof preview!=='object')return 'Vista previa no disponible.';
  const blocked=reasonMessages[preview.reason];
  if(blocked)return blocked;
  if(preview.reason==='aged_records_counted'){
    if(!Number.isSafeInteger(preview.agedRecordCount)||preview.agedRecordCount<0)return 'Conteo no disponible; no se aplicará borrado.';
    if(preview.legalHoldsEvaluated===true){
      if(!Number.isSafeInteger(preview.activeHoldCount)||preview.activeHoldCount<0||!Number.isSafeInteger(preview.heldAgedRecordCount)||preview.heldAgedRecordCount<0||preview.heldAgedRecordCount>preview.agedRecordCount)return 'Evaluación de holds incompleta; no se aplicará borrado.';
      if(preview.activeHoldCount>0)return `${preview.agedRecordCount} registros por antigüedad · ${preview.activeHoldCount} hold(s) de clase completa · ${preview.heldAgedRecordCount} protegidos · sin borrado.`;
      return `${preview.agedRecordCount} registros por antigüedad · holds evaluados, ninguno activo · sin borrado.`;
    }
    return apiMode?`${preview.agedRecordCount} registros por antigüedad · legal hold no evaluado · sin borrado.`:`Vista previa de demo · ${preview.agedRecordCount} registros ficticios por antigüedad · legal hold no evaluado · sin borrado.`;
  }
  return 'Vista previa no disponible; no se aplicará borrado.';
}
