import{createStaffPolicyUploadFlow}from'./staff-policy-upload-flow.js';
const flows=new WeakMap();
import { claimCreatePolicyUploadAllowed, claimCreatePolicyUploadIsCurrent } from './claim-create-policy-upload.js';

export async function uploadStaffClaimPolicyDocument({
  staffClaimCreate,
  staffAuthSession,
  staffClaimsView,
  expected,
  staffClaimsClientForSession,
  renderStaffAuthGate,
  localApiErrorMessage,
  clearStaffClaimsWorkspace,
  ownerCurrent = () => true,
  storage,
}) {
  const { upload, generation, clientId, agencyId, snapshot } = expected;
  const file = upload?.file,policyId=staffClaimCreate.values.policyId||null;
  const membershipId=snapshot.selectedAgency?.membershipId,role=snapshot.selectedAgency?.role;
  const allowed = claimCreatePolicyUploadAllowed({
    clientId,
    documentsWrite: staffClaimCreate.documentsWrite,
    mortgageVisible: staffClaimCreate.mortgageVisible,
  });
  const isRequestCurrent = (requireKey=true) => generation === staffClaimCreate.generation
    && clientId === staffClaimCreate.clientId
    && agencyId === staffAuthSession.snapshot.selectedAgency?.agencyId
    && staffClaimCreate.open
    && staffClaimsView() === 'list'
    && (!requireKey||staffClaimCreate.policyUpload?.idempotencyKey === upload?.idempotencyKey);
  const hasCurrentWriteScope = () => claimCreatePolicyUploadAllowed({
    clientId,
    documentsWrite: staffClaimCreate.documentsWrite,
    mortgageVisible: staffClaimCreate.mortgageVisible,
  });
  const isCurrent = () => isRequestCurrent()
    && snapshot === staffAuthSession.snapshot
    && ownerCurrent()
    && membershipId===staffAuthSession.snapshot.selectedAgency?.membershipId
    && role===staffAuthSession.snapshot.selectedAgency?.role
    && policyId===(staffClaimCreate.values.policyId||null)
    && hasCurrentWriteScope()
    && claimCreatePolicyUploadIsCurrent({
      generation,
      currentGeneration: staffClaimCreate.generation,
      clientId,
      currentClientId: staffClaimCreate.clientId,
      agencyId,
      currentAgencyId: staffAuthSession.snapshot.selectedAgency?.agencyId,
      viewOpen: true,
    })
    && staffAuthSession.snapshot === snapshot;

  if (!allowed) {
    if (!isRequestCurrent()) return;
    staffClaimCreate.policyUpload = { ...upload, busy: false, error: 'Upload Policy requiere documents.write y permiso de visibilidad Mortgage para esta agencia.', message: '' };
    renderStaffAuthGate();
    return;
  }
  if (!file) {
    if (!isRequestCurrent()) return;
    staffClaimCreate.policyUpload = { ...upload, busy: false, error: 'Selecciona un archivo de póliza o usa el PDF sintético de demo.', message: '' };
    renderStaffAuthGate();
    return;
  }
  if (!isCurrent()) return;

  let projected=false;
  const inFlight=staffClaimCreate.policyUpload = { ...upload, busy: true, error: '', message: '' };
  renderStaffAuthGate();
  try {
    const client = await staffClaimsClientForSession();
    if (!isCurrent()) {
      if (isRequestCurrent() && (snapshot !== staffAuthSession.snapshot || !hasCurrentWriteScope())) {
        staffClaimCreate.policyUpload = { ...staffClaimCreate.policyUpload, busy: false, error: snapshot !== staffAuthSession.snapshot ? 'La sesión o el rol cambiaron. La selección local se borró; vuelve a verificar permisos antes de cargar.' : 'El permiso de escritura o la visibilidad Mortgage cambió. La selección local se borró; vuelve a verificar permisos antes de cargar.', message: '', file: null, idempotencyKey: '' };
        renderStaffAuthGate();
      }
      return;
    }
    let flow=flows.get(staffClaimCreate);if(!flow?.current()){flow?.dispose();flow=createStaffPolicyUploadFlow({client,clientId,getContext:()=>staffAuthSession.snapshot,current:isCurrent,storage,nonce:()=>upload.idempotencyKey||crypto.randomUUID()});flows.set(staffClaimCreate,flow)}
    const ok=flow.state.marker?await flow.recover('retry'):await flow.uploadPolicy(file,policyId);
    if(!ok)throw Object.assign(new Error(flow.state.message||'uncertain'),{status:flow.state.errorStatus});
    const document=flow.state.committed?.record;
    if(!document){projected=true;staffClaimCreate.policyUpload={busy:false,error:'',message:'Carga confirmada por su resultado guardado. Consulta los documentos actuales del cliente; no se reenvió el archivo.',file:null,idempotencyKey:'',document:null,confirmedDocumentId:flow.state.committed?.recordId};return}
    if (!isCurrent()) return;
    projected=true;staffClaimCreate.policyUpload = {
      busy: false,
      error: '',
      message: 'La póliza quedó en cuarentena interna con escaneo pendiente. No se envió a IA ni a servicios externos; el archivo pertenece al expediente del cliente y todavía no está asociado al claim que vas a crear.',
      file: null,
      idempotencyKey: '',
      document,
    };
  } catch (error) {
    if (!isCurrent()) return;
    projected=true;staffClaimCreate.policyUpload = {
      ...staffClaimCreate.policyUpload,
      busy: false,
      error: error.status ? localApiErrorMessage(error.status) : 'No se pudo cargar el documento. Revisa el formato e inténtalo de nuevo.',
      message: '',
    };
    if (error.status === 403) {
      staffClaimCreate.documentsWrite = false;
      staffClaimCreate.mortgageVisible = false;
      staffClaimCreate.policyUpload = { ...staffClaimCreate.policyUpload, file: null, idempotencyKey: '' };
    }
    if (error.status === 401) {
      await staffAuthSession.inspect();
      if (isRequestCurrent()) {
        if (staffAuthSession.snapshot.mode !== 'workspace-unavailable') clearStaffClaimsWorkspace();
        else {
          staffClaimCreate.policyUpload = { busy: false, error: 'La sesión expiró. La selección local se borró y debes autenticarte de nuevo.', message: '', file: null, idempotencyKey: '', document: null };
          renderStaffAuthGate();
        }
      }
    }
  } finally {
    if(isRequestCurrent()&&staffClaimCreate.policyUpload===inFlight&&!isCurrent()){projected=true;staffClaimCreate.policyUpload={busy:false,error:'El contexto de la carga cambió. La selección local se borró; verifica los documentos actuales antes de volver a cargar. Una respuesta anterior puede haberse confirmado.',message:'',file:null,idempotencyKey:'',document:null}}
    if (isRequestCurrent()||projected&&isRequestCurrent(false)) renderStaffAuthGate();
  }
}
