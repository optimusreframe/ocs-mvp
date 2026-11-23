import { isProductionWorkerCompositionRegistered } from '../production-worker-runtime.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const COMPOSITION_ID = /^[a-z][a-z0-9-]{1,62}[a-z0-9]$/;
const RESOURCE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const PROVIDER_BY_CHANNEL = Object.freeze({ email: 'gmail', sms: 'vonage' });
const contracts = new WeakMap();
const compositions = new WeakMap();

function invalid() {
  throw new Error('Production Portal delivery composition is invalid or unavailable.');
}

/** Static code contract. It contains no repository, credential, or network capability. */
export function createProductionPortalStepUpDeliveryContract({
  agencyId, workerCompositionId, workerRegistry, databaseResourceId,
} = {}) {
  if (!UUID.test(agencyId ?? '') || !COMPOSITION_ID.test(workerCompositionId ?? '')
    || !RESOURCE_ID.test(databaseResourceId ?? '') || databaseResourceId.includes('..')
    || !isProductionWorkerCompositionRegistered({
      workerKind: 'portal-delivery', compositionId: workerCompositionId, registry: workerRegistry,
    })) invalid();
  const contract = Object.freeze({
    kind: 'ocs-portal-stepup-delivery-contract-v1',
    agencyId: agencyId.toLowerCase(), workerKind: 'portal-delivery',
    workerCompositionId, databaseResourceId,
  });
  contracts.set(contract, Object.freeze({ agencyId: contract.agencyId, workerCompositionId, workerRegistry, databaseResourceId }));
  return contract;
}

export function assertProductionPortalStepUpDeliveryContract(contract, { agencyId } = {}) {
  const binding = contract && contracts.get(contract);
  if (!binding || !UUID.test(agencyId ?? '') || binding.agencyId !== agencyId.toLowerCase()
    || contract.agencyId !== binding.agencyId || contract.workerKind !== 'portal-delivery'
    || contract.databaseResourceId !== binding.databaseResourceId
    || !isProductionWorkerCompositionRegistered({
      workerKind: 'portal-delivery', compositionId: binding.workerCompositionId, registry: binding.workerRegistry,
    })) invalid();
  return contract;
}

/** Bind only the API's boolean-only readiness projection after tenant DB preflight succeeds. */
export function createProductionPortalStepUpDeliveryComposition({ contract, readinessRepository } = {}) {
  const binding = contract && contracts.get(contract);
  if (!binding || !readinessRepository || typeof readinessRepository.resolveChannelReadiness !== 'function') invalid();
  const composition = Object.freeze({
    kind: 'ocs-portal-stepup-delivery-readiness-v1',
    agencyId: binding.agencyId,
    workerCompositionId: binding.workerCompositionId,
    async supportsChannel({ agencyId: requestedAgencyId, channel } = {}) {
      if (typeof requestedAgencyId !== 'string' || requestedAgencyId.toLowerCase() !== binding.agencyId) return false;
      const provider = PROVIDER_BY_CHANNEL[channel];
      if (!provider) return false;
      try {
        const evidence = await readinessRepository.resolveChannelReadiness({
          agencyId: binding.agencyId, provider, databaseResourceId: binding.databaseResourceId,
        });
        const observedAt = Date.parse(evidence?.observedAt ?? '');
        const now = Date.now();
        return evidence?.agencyId === binding.agencyId && evidence?.provider === provider && evidence?.ready === true
          && Number.isFinite(observedAt) && observedAt <= now + 2_000 && now - observedAt <= 60_000;
      } catch {
        return false;
      }
    },
  });
  compositions.set(composition, Object.freeze({ contract, binding, readinessRepository }));
  return composition;
}

export function assertProductionPortalStepUpDeliveryComposition(composition, { agencyId } = {}) {
  const state = composition && compositions.get(composition);
  if (!state || !UUID.test(agencyId ?? '') || state.binding.agencyId !== agencyId.toLowerCase()) invalid();
  assertProductionPortalStepUpDeliveryContract(state.contract, { agencyId });
  return composition;
}
