import {projectStaffSignatureSource} from './staff-signature-packet-sdk.js';
import {approvalSourceMutationAllowed} from './approval-task-source.js';
import {bindStaffInterfaceLanguageLabel as bind} from './staff-interface-language-control.js';
export const signatureReadCapabilities=Object.freeze(['approvals.read','claims.read','documents.read']);
export const signaturePrepareCapabilities=Object.freeze([...signatureReadCapabilities,'approvals.write','approvals.decide']);
export function canPrepareStaffSignature(row,capabilities){
 if(!row||row.actionType!=='signature_packet'||row.status!=='approved'||!row.claimId||!row.decidedBy||row.decidedBy===row.createdBy||row.appliedSignaturePacketId||!approvalSourceMutationAllowed(row)||!signaturePrepareCapabilities.every(k=>capabilities.has(k)))return false;
 try{projectStaffSignatureSource(row.preview);return true;}catch{return false;}
}
export function renderStaffApprovalSignature({document,selected,capabilities,current,locked=false,busy=false,packet=null,error=false,confirming=false,onPrepare,onConfirm,onCancel,onRead}={}){
 if(!selected||selected.actionType!=='signature_packet'||selected.status!=='approved'||!signatureReadCapabilities.every(k=>capabilities.has(k)))return null;
 const root=document.createElement('section');root.dataset.approvalSignature='';root.className='ocs-staff-approval-signature';root.setAttribute('data-portal-translate','off');
 const label=(tag,es,en)=>{const n=document.createElement(tag);bind(n,{es,en},document);return n;};
 const literal=(tag,value)=>{const n=document.createElement(tag);n.textContent=String(value);n.dataset.portalTranslate='off';return n;};
 const button=(es,en,fn,{read=false,disabled=false}={})=>{const n=label('button',es,en);n.type='button';n.className='btn sm';n.disabled=busy||disabled||!read&&locked;if(read)n.dataset.approvalSignatureRead='';n.addEventListener('click',()=>{if(current()&&n.isConnected&&!n.disabled)fn();});root.append(n);return n;};
 root.append(label('h3','Paquete interno de firma','Internal signature packet'),label('p','Sólo metadatos internos. No se envían invitaciones, no se capturan firmas y no tiene efecto legal.','Internal metadata only. No invitations are sent, no signatures are captured, and it has no legal effect.'));
 function source(value){const box=document.createElement('dl');for(const [es,en,v]of [['Documento','Document',value.documentLabel],['Versión del documento','Document version',value.documentVersion],['Hash del documento','Document hash',value.documentSha256]])box.append(label('dt',es,en),literal('dd',v));root.append(box);const list=document.createElement('ol');for(const signer of value.signers){const li=document.createElement('li');li.append(label('span',signer.kind==='policyholder'?'Titular · ':'Miembro de agencia · ',signer.kind==='policyholder'?'Policyholder · ':'Agency member · '),literal('span',signer.id));list.append(li);}root.append(label('p','Firmantes en orden de revisión','Signers in review order'),list);}
 if(packet&&packet.id===selected.appliedSignaturePacketId&&packet.approvalId===selected.id&&packet.claimId===selected.claimId){root.append(label('strong','Preparado · no enviado ni firmado','Prepared · not sent or signed'),literal('p',packet.id));source(packet);}
 else if(selected.appliedSignaturePacketId){root.append(label('p','Hay un paquete interno preparado. Consulta sus metadatos autorizados actuales.','An internal packet has been prepared. Read its currently authorized metadata.'));}
 if(selected.appliedSignaturePacketId)button('Consultar paquete preparado','Read prepared packet',onRead,{read:true});
 else if(canPrepareStaffSignature(selected,capabilities)){
  if(confirming){const heading=label('h4','Confirmar preparación interna','Confirm internal preparation');heading.tabIndex=-1;root.append(heading);source(selected.preview);root.append(label('p','Se guardará esta instantánea de la propuesta aprobada. Su versión y permisos se verificarán de nuevo.','This snapshot of the approved proposal will be saved. Its version and permissions will be checked again.'));button('Confirmar preparación del paquete','Confirm packet preparation',onConfirm);button('Descartar preparación','Discard preparation',onCancel);}
  else button('Preparar paquete interno','Prepare internal packet',onPrepare);
 }else root.append(label('p','La propuesta necesita una fuente documental completa y revisión independiente antes de poder preparar un paquete.','The proposal needs a complete document source and independent review before a packet can be prepared.'));
 if(busy){const n=label('p','Verificando paquete interno…','Checking internal packet…');n.setAttribute('role','status');root.append(n);}
 if(error){const n=label('p','No se pudo verificar el paquete. Actualiza la propuesta y vuelve a consultar.','The packet could not be verified. Refresh the proposal and read it again.');n.setAttribute('role','alert');root.append(n);}
 return root;
}
