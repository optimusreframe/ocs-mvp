import { dashboardDemoPanelCopy } from './dashboard-demo-panel-copy.js';

const supportedSteps = new Set(['claim', 'task', 'document', 'communication', 'approval']);

export function createGuidedClaimJourneyStep({ id, claim = null, language = 'es', date = new Date() } = {}) {
  if (!supportedSteps.has(id)) return null;
  const copy = dashboardDemoPanelCopy(language);
  const claimId = claim?.ocsId || '';
  const steps = {
    claim: {
      route: 'claims',
      form: 'new-claim',
      seed: {
        customer: 'Sofia Rivera · demo',
        email: 'sofia.rivera@example.invalid',
        lossType: copy.seedLossType,
        date: date.toISOString().slice(0, 10),
        state: 'Florida',
        address: copy.seedAddress,
        carrier: copy.seedCarrier,
        assignee: 'Alex Parker',
        nextAction: copy.seedNextAction,
      },
    },
    task: {
      route: 'tasks',
      form: 'new-task',
      seed: { title: copy.seedTaskTitle, relatedClaim: claimId, assignee: 'Alex Parker', priority: copy.seedPriority, checklist: copy.seedChecklist },
    },
    document: {
      route: 'documents',
      form: 'new-document',
      seed: { title: copy.seedDocumentTitle, relatedClaim: claimId, visibility: copy.seedVisibility },
    },
    communication: {
      route: 'email',
      form: 'new-communication',
      seed: {
        title: copy.seedCommunicationTitle,
        channel: 'Email',
        contact: `${claim?.customer || copy.clientLabel} · ${copy.contactLabel}`,
        assignee: 'Alex Parker',
        tag: copy.seedFollowUpTag,
        relatedClaim: claimId,
        content: copy.seedCommunicationContent,
        status: String(language).toLowerCase().startsWith('en') ? 'Local draft' : 'Borrador local',
      },
    },
    approval: { route: 'approvals', form: '' },
  };
  const step = steps[id];
  return { ...step, id, description: copy.stepDescription(id) };
}
