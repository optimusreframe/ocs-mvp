const classification = {
  email_draft: 'external_action_proposal',
  email_classification: 'local_only',
  client_claim_intake: 'local_only',
  sms_draft: 'external_action_proposal',
  call_note: 'external_action_proposal',
  document_generation: 'external_action_proposal',
  portal_update: 'external_action_proposal',
  ai_proposal: 'external_action_proposal',
  payment_proposal: 'external_action_proposal',
  signature_packet: 'external_action_proposal',
  workflow_change: 'external_action_proposal',
};

export const APPROVAL_ACTION_CLASSIFICATION = Object.freeze(classification);
export const APPROVAL_ACTION_TYPES = Object.freeze(Object.keys(classification));
export const EXTERNAL_ACTION_PROPOSAL_TYPES = Object.freeze(
  APPROVAL_ACTION_TYPES.filter((actionType) => classification[actionType] === 'external_action_proposal'),
);
export const LOCAL_ONLY_APPROVAL_ACTION_TYPES = Object.freeze(
  APPROVAL_ACTION_TYPES.filter((actionType) => classification[actionType] === 'local_only'),
);

export function classifyApprovalAction(actionType) {
  return APPROVAL_ACTION_CLASSIFICATION[actionType] ?? null;
}
