import { dashboardDemoPanelCopy } from './dashboard-demo-panel-copy.js';
import { orderChildrenPreservingFocus } from './dom-child-order.js';

export function createDashboardDemoPanels({ state, getCommunications = () => state.communications || [], getActivities = () => state.activity || [], getLanguage = () => state.uiLanguage || 'es', documentRef = document }) {
function renderDemoJourney(copy) {
  const screen = documentRef.getElementById('dashboard');
  const head = screen?.querySelector('.screenhead');
  if (!screen || !head) return;
  let card = screen.querySelector('.demo-journey');
  if (!card) {
    card = documentRef.createElement('section'); card.className = 'card demo-journey'; card.setAttribute('aria-labelledby', 'demo-journey-title');
    head.after(card);
  }
  const claim = state.claims.find((item) => item.ocsId === state.demoJourneyClaimId);
  const claimId = claim?.ocsId || '';
  const steps = [
    { id: 'claim', label: copy.journeySteps[0], screen: 'claims', kind: 'claim', done: Boolean(claim), seed: { customer: 'Sofia Rivera · demo', email: 'sofia.rivera@example.invalid', lossType: copy.seedLossType, date: new Date().toISOString().slice(0, 10), state: 'Florida', address: copy.seedAddress, carrier: copy.seedCarrier, assignee: 'Alex Parker', nextAction: copy.seedNextAction } },
    { id: 'task', label: copy.journeySteps[1], screen: 'tasks', kind: 'task', done: Boolean(claimId && state.tasks.some((item) => item.relatedClaim === claimId)), seed: { title: copy.seedTaskTitle, relatedClaim: claimId, assignee: 'Alex Parker', priority: copy.seedPriority, checklist: copy.seedChecklist } },
    { id: 'document', label: copy.journeySteps[2], screen: 'documents', kind: 'document', done: Boolean(claimId && state.documents.some((item) => item.relatedClaim === claimId)), seed: { title: copy.seedDocumentTitle, relatedClaim: claimId, visibility: copy.seedVisibility } },
    { id: 'communication', label: copy.journeySteps[3], screen: 'email', kind: 'communication', done: Boolean(claimId && getCommunications().some((item) => item.relatedClaim === claimId)), seed: { title: copy.seedCommunicationTitle, channel: 'Email', contact: `Sofia Rivera · ${copy.contactLabel}`, assignee: 'Alex Parker', tag: copy.seedFollowUpTag, relatedClaim: claimId, content: copy.seedCommunicationContent, status: 'Local draft' } },
    { id: 'approval', label: copy.journeySteps[4], screen: 'approvals', done: Boolean(claimId && getCommunications().some((item) => item.relatedClaim === claimId && /Approved|Reviewed|Aprobado|Revisado/i.test(item.status || ''))), readOnly: true },
  ];
  const doneCount = steps.filter((step) => step.done).length;
  const nextStep = steps.find((step) => !step.done);
  card.replaceChildren();
  const header = documentRef.createElement('div'); header.className = 'demo-journey-header';
  const copyBlock = documentRef.createElement('div');
  const title = documentRef.createElement('h2'); title.id = 'demo-journey-title'; title.textContent = copy.journeyTitle;
  const description = documentRef.createElement('p'); description.textContent = claim ? copy.journeyClaimDescription(claim) : copy.journeyDescription;
  copyBlock.append(title, description);
  const progress = documentRef.createElement('span'); progress.className = 'pill violet'; progress.textContent = `${doneCount}/5 ${copy.steps}`;
  header.append(copyBlock, progress); card.append(header);
  const list = documentRef.createElement('ol'); list.className = 'demo-journey-steps';
  steps.forEach((step, index) => {
    const item = documentRef.createElement('li'); item.className = step.done ? 'done' : step === nextStep ? 'current' : 'locked';
    const badge = documentRef.createElement('span'); badge.className = 'journey-number'; badge.textContent = step.done ? '✓' : String(index + 1);
    const label = documentRef.createElement('span'); label.className = 'journey-label'; label.textContent = step.label;
    const status = documentRef.createElement('span'); status.className = 'journey-status'; status.textContent = step.done ? copy.doneLocal : step === nextStep ? copy.next : copy.pending;
    item.append(badge, label, status); list.append(item);
  });
  card.append(list);
  const footer = documentRef.createElement('div'); footer.className = 'demo-journey-footer';
  const action = documentRef.createElement(nextStep ? 'button' : 'span'); action.className = nextStep ? 'btn primary' : 'pill green';
  if (nextStep) { action.type = 'button'; action.dataset.journeyStep = nextStep.id; }
  action.textContent = nextStep ? `${copy.openStep} · ${nextStep.label}` : copy.complete;
  footer.append(action);
  const note = documentRef.createElement('span'); note.className = 'smalltxt'; note.textContent = copy.journeyPrivacy; footer.append(note);
  card.append(footer);
}

function renderDemoScenarios(copy) {
  const screen = documentRef.getElementById('dashboard');
  const head = screen?.querySelector('.screenhead');
  if (!screen || !head) return;
  let panel = screen.querySelector('.demo-scenarios');
  if (!panel) { panel = documentRef.createElement('section'); panel.className = 'card demo-scenarios'; panel.setAttribute('aria-labelledby', 'demo-scenarios-title'); head.after(panel); }
  panel.replaceChildren();
  const top = documentRef.createElement('div'); top.className = 'cardhead';
  const copyBlock = documentRef.createElement('div'); const title = documentRef.createElement('h2'); title.id = 'demo-scenarios-title'; title.className = 'cardtitle'; title.textContent = copy.scenariosTitle;
  const desc = documentRef.createElement('p'); desc.className = 'cardsub'; desc.textContent = copy.scenariosDescription; copyBlock.append(title, desc);
  const badge = documentRef.createElement('span'); badge.className = 'pill blue'; badge.textContent = copy.fictionalData; top.append(copyBlock, badge); panel.append(top);
  const scenarios = ['claim', 'portal', 'accounting'].map((id, index) => [id, ...copy.scenarios[index]]);
  const list = documentRef.createElement('div'); list.className = 'demo-scenario-list';
  scenarios.forEach(([id, label, summary]) => {
    const card = documentRef.createElement('article'); card.className = 'demo-scenario';
    const name = documentRef.createElement('strong'); name.textContent = label;
    const detail = documentRef.createElement('small'); detail.textContent = summary;
    const button = documentRef.createElement('button'); button.type = 'button'; button.className = 'btn sm'; button.dataset.demoScenario = id; button.textContent = copy.addScenario;
    card.append(name, detail, button); list.append(card);
  });
  panel.append(list);
}

function renderActivityAudit(copy) {
  ['admin', 'dashboard'].forEach((screenId) => {
    const screen = documentRef.getElementById(screenId); const head = screen?.querySelector('.screenhead');
    if (!screen || !head) return;
    let panel = screen.querySelector('.demo-activity-audit');
    if (!panel) { panel = documentRef.createElement('section'); panel.className = 'card demo-activity-audit'; head.after(panel); }
    panel.replaceChildren();
    const title = documentRef.createElement('div'); title.className = 'cardhead';
    const heading = documentRef.createElement('strong'); heading.textContent = screenId === 'admin' ? copy.changeAudit : copy.recentActivity;
    const activities=getActivities();
    const badge = documentRef.createElement('span'); badge.className = 'pill blue'; badge.textContent = `${activities.length} ${activities.length === 1 ? copy.eventOne : copy.eventMany}`; title.append(heading, badge); panel.append(title);
    const entries = activities.slice(0, screenId === 'admin' ? 8 : 4);
    if (!entries.length) { const empty = documentRef.createElement('p'); empty.className = 'smalltxt'; empty.textContent = copy.emptyActivity; panel.append(empty); return; }
    entries.forEach((entry) => {
      const row = documentRef.createElement('div'); row.className = 'demo-audit-row';
      const label = documentRef.createElement('span'); label.textContent = entry.label;
      const meta = documentRef.createElement('small'); meta.textContent = `${entry.actor || copy.defaultAdmin} · ${new Date(entry.at).toLocaleString()}`;
      row.append(label, meta); panel.append(row);
    });
  });
  const taskScreen = documentRef.getElementById('tasks');
  if (taskScreen) {
    let history = taskScreen.querySelector('.task-movement-history');
    if (!history) { history = documentRef.createElement('section'); history.className = 'card task-movement-history'; taskScreen.querySelector('.screenhead')?.after(history); }
    history.replaceChildren();
    const title = documentRef.createElement('div'); title.className = 'cardhead'; const heading = documentRef.createElement('strong'); heading.textContent = copy.taskHistory;
    const movementCount = (state.taskMovements || []).length;
    const badge = documentRef.createElement('span'); badge.className = 'pill blue'; badge.textContent = `${movementCount} ${movementCount === 1 ? copy.movementOne : copy.movementMany}`; title.append(heading, badge); history.append(title);
    const movements = (state.taskMovements || []).slice(0, 6);
    if (!movements.length) { const empty = documentRef.createElement('p'); empty.className = 'smalltxt'; empty.textContent = copy.emptyTaskHistory; history.append(empty); }
    movements.forEach((movement) => { const row = documentRef.createElement('div'); row.className = 'demo-audit-row'; const label = documentRef.createElement('span'); label.textContent = `${movement.title}: ${movement.from} → ${movement.to}`; const meta = documentRef.createElement('small'); meta.textContent = `${movement.actor} · ${new Date(movement.at).toLocaleString()}`; row.append(label, meta); history.append(row); });
  }
}

function arrangeDashboardSections() {
  const dashboard = documentRef.getElementById('dashboard');
  if (!dashboard) return;
  const ordered = [
    dashboard.querySelector('.screenhead'),
    dashboard.querySelector('.kpis'),
    dashboard.querySelector('.dashboardgrid'),
    dashboard.querySelector('.demo-journey'),
    dashboard.querySelector('.full-demo-records'),
    dashboard.querySelector('.demo-scenarios'),
    dashboard.querySelector('.demo-activity-audit'),
    ...[...dashboard.children].filter((child) => child.matches('.smalltxt.mt')),
  ].filter(Boolean);
  orderChildrenPreservingFocus(dashboard, ordered);
}

  function render() {
    const copy = dashboardDemoPanelCopy(getLanguage());
    renderDemoJourney(copy);
    renderDemoScenarios(copy);
    renderActivityAudit(copy);
    arrangeDashboardSections();
  }
  return Object.freeze({ render });
}
