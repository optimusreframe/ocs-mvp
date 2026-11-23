export function renderCustomDataTable(label,context) {
  const {document,state,applyCustomDataTableSort,applyModuleGrouping,customDataClaimFixtures,renderCustomDataEntityTable}=context;
  const wrap = document.querySelector('#customdata .tablewrap');
  if (!wrap) return;
  if (context.getCustomDataClaimsTableMarkup() === null) context.setCustomDataClaimsTableMarkup(wrap.innerHTML);
  const claims = customDataClaimFixtures();
  if (label === 'Clients') {
    const clients = new Map();
    claims.forEach((claim) => { const key = claim.customer.toLocaleLowerCase(); if (!clients.has(key)) clients.set(key, { name: claim.customer, address: claim.address || '—', claims: [], claimId: claim.claimId }); const client = clients.get(key); if (client.address === '—' && claim.address) client.address = claim.address; if (!client.claims.includes(claim.claimId)) client.claims.push(claim.claimId); });
    state.clients.forEach((client) => { const rawName = String(client.name || '').trim(); const matchingFixture = claims.find((claim) => rawName.toLocaleLowerCase().startsWith(claim.customer.toLocaleLowerCase())); const name = matchingFixture?.customer || rawName.split(' + ')[0]?.trim() || rawName; const key = name.toLocaleLowerCase(); if (!key) return; const entry = clients.get(key) || { name, address: '—', claims: [], claimId: matchingFixture?.claimId || '' }; const address = client.address || (matchingFixture ? rawName.slice(matchingFixture.customer.length).replace(/^\s*\+?\s*/, '').trim() : rawName.split(' + ').slice(1).join(' + ').trim()); if (address) entry.address = address; entry.email = client.email || entry.email || ''; entry.recordId = client.id; clients.set(key, entry); });
    renderCustomDataEntityTable(label, ['Client', 'Primary property', 'Linked claims', 'Demo email', 'Open claim', 'Actions'], [...clients.values()].map((client) => ({ values: [client.name, client.address, client.claims.length, client.email || 'No demo email', client.claimId ? 'Related claim' : 'No linked claim', client.recordId ? 'Editar / eliminar' : 'Fixture · lectura'], claimId: client.claimId, recordId: client.recordId, recordKind: 'client' })), 'No synthetic client records are available.');
    if(Number.isInteger(state.moduleGroups?.customdata))applyModuleGrouping('customdata',state.moduleGroups.customdata,document.querySelector('#customdata .boardhead button.filter:nth-of-type(3)'));
    return;
  }
  if (label === 'Participants') {
    const participants = new Map();
    claims.forEach((claim) => String(claim.assignee || '').split(' · ').map((name) => name.trim()).filter(Boolean).forEach((name) => { const key = `${name.toLocaleLowerCase()}|${claim.claimId}`; participants.set(key, { name, claim, role: 'Assigned · demo' }); }));
    renderCustomDataEntityTable(label, ['Participant', 'Demo role', 'Linked client', 'Claim', 'Open claim', 'Actions'], [...participants.values()].map(({ name, claim, role }) => ({ values: [name, role, claim.customer, claim.claimId, 'Open claim', 'Assignment lives on claim'], claimId: claim.claimId })), 'No synthetic participant assignments are available.');
    if(Number.isInteger(state.moduleGroups?.customdata))applyModuleGrouping('customdata',state.moduleGroups.customdata,document.querySelector('#customdata .boardhead button.filter:nth-of-type(3)'));
    return;
  }
  if (label === 'Tasks') {
    const tasks = claims.map((claim) => ({ title: claim.nextAction, claim, status: claim.phase, assignee: claim.assignee, due: claim.due, recordKind: '', recordId: '' }));
    (state.tasks || []).forEach((task) => tasks.push({ title: task.title, claim: claims.find((claim) => claim.claimId === task.relatedClaim) || { customer: 'No linked client', claimId: task.relatedClaim || '' }, status: task.status || task.priority || 'Local demo', assignee: task.assignee || 'Unassigned', due: task.dueDate || task.due || '—', recordKind: 'task', recordId: task.id }));
    renderCustomDataEntityTable(label, ['Task', 'Linked client', 'Claim', 'Status / priority', 'Assignee', 'Due', 'Open claim', 'Actions'], tasks.map((task) => ({ values: [task.title, task.claim.customer, task.claim.claimId || '—', task.status, task.assignee, task.due, task.claim.claimId ? 'Open claim' : 'No linked claim', task.recordId ? 'Editar / eliminar' : 'Claim next action · lectura'], claimId: task.claim.claimId, recordId: task.recordId, recordKind: task.recordKind })), 'No synthetic task records are available.');
    if(Number.isInteger(state.moduleGroups?.customdata))applyModuleGrouping('customdata',state.moduleGroups.customdata,document.querySelector('#customdata .boardhead button.filter:nth-of-type(3)'));
    return;
  }
  if (label === 'Documents') {
    const documents = [...document.querySelectorAll('#documents .tablewrap tbody tr')].map((row) => { const cells = [...row.cells]; return { name: cells[0]?.querySelector('b')?.innerText.trim() || cells[0]?.innerText.trim() || 'Document demo', type: cells[1]?.innerText.trim() || 'Metadata', source: cells[3]?.innerText.trim() || 'Demo', detail: cells[4]?.innerText.trim() || 'Metadata only' }; });
    (state.documents || []).forEach((item) => documents.push({ name: item.title || item.fileName || 'Local document demo', type: item.documentType || item.fileType || 'Metadata', detail: item.visibility || item.status || 'Local demo · metadata only', source: 'localStorage · synthetic metadata', recordId: item.id, recordKind: 'document' }));
    renderCustomDataEntityTable(label, ['Document', 'Type', 'Status / visibility', 'Data source', 'Actions'], documents.map((item) => ({ values: [item.name, item.type, item.detail, item.source ? `${item.source} · synthetic metadata` : 'Local metadata only', item.recordId ? 'Editar / eliminar' : 'Fixture · lectura'], recordId: item.recordId, recordKind: item.recordKind })), 'No document metadata is available in this demo.');
    if(Number.isInteger(state.moduleGroups?.customdata))applyModuleGrouping('customdata',state.moduleGroups.customdata,document.querySelector('#customdata .boardhead button.filter:nth-of-type(3)'));
    return;
  }
  if (label !== 'Properties') { wrap.innerHTML = context.getCustomDataClaimsTableMarkup() || ''; applyCustomDataTableSort(); return; }
  const table = document.createElement('table');
  const head = document.createElement('thead');
  const heading = document.createElement('tr');
  ['Property address', 'Policyholder', 'Linked claim', 'Carrier', 'Region', 'Open claim'].forEach((label) => {
    const cell = document.createElement('th'); cell.textContent = label; heading.append(cell);
  });
  head.append(heading); table.append(head);
  const body = document.createElement('tbody');
  const properties = new Map();
  state.claims.forEach((claim) => {
    const combinedAddress = String(claim.address || '').trim();
    const combinedPolicyholder = String(claim.customer || '').trim();
    const separator = combinedAddress.lastIndexOf(' + ');
    const address = separator >= 0 ? combinedAddress.slice(separator + 3).trim() : combinedAddress;
    const policyholder = combinedPolicyholder.split(' + ')[0]?.trim() || 'Policyholder demo';
    const claimId = String(claim.ocsId || '').trim();
    if (!address || !claimId) return;
    const key = address.toLocaleLowerCase();
    if (!properties.has(key)) properties.set(key, {
      address,
      policyholder,
      claimId,
      carrier: String(claim.carrier || 'Pending assignment'),
      region: String(claim.state || address.split('·').at(-1) || '—').trim(),
    });
  });
  [...properties.values()].sort((a, b) => a.address.localeCompare(b.address)).forEach((property) => {
    const row = document.createElement('tr');
    [property.address, property.policyholder, property.claimId, property.carrier, property.region].forEach((value) => {
      const cell = document.createElement('td'); cell.textContent = value; row.append(cell);
    });
    const actionCell = document.createElement('td');
    const action = document.createElement('button'); action.type = 'button'; action.className = 'btn sm';
    action.textContent = 'Open claim'; action.dataset.customerClaimId = property.claimId;
    actionCell.append(action); row.append(actionCell); body.append(row);
  });
  if (!body.children.length) {
    const row = document.createElement('tr'); const cell = document.createElement('td');
    cell.colSpan = 6; cell.textContent = 'No property records in the synthetic demo data.';
    row.append(cell); body.append(row);
  }
  table.append(body); wrap.replaceChildren(table);
  table.setAttribute('aria-label', 'Synthetic property records linked to demo claims');
  applyCustomDataTableSort();
  if(Number.isInteger(state.moduleGroups?.customdata))applyModuleGrouping('customdata',state.moduleGroups.customdata,document.querySelector('#customdata .boardhead button.filter:nth-of-type(3)'));
}

