export function renderStaffClaimDocumentRecovery(context,doc=document){
 const scope=context.staffClaimDetailReadIdentity,epoch=context.staffDocumentReadGeneration,version=context.staffClaimsDetail?.version;
 const button=doc.createElement('button');button.type='button';button.className='btn';button.textContent=doc.documentElement?.lang==='en'?'Recheck claim documents':'Volver a verificar documentos del claim';
 button.addEventListener('click',()=>{if(!button.isConnected||!scope?.current()||context.staffClaimDetailReadIdentity!==scope||context.staffDocumentReadGeneration!==epoch||context.staffClaimsDetail?.version!==version||context.staffClaimDocumentPanel||context.staffClaimDocumentPanelLoading)return;void context.reloadStaffClaimDocuments()});return button;
}
