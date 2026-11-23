export const LOCAL_FINANCE_BROWSER_ROWS = Object.freeze([
  {id:'browser-sheet-row-001',sourceReference:'TX-DEMO-001',sourceDate:'2026-10-24',customerLabel:'Demo Client A',claimReference:'OCS-DEMO-01482',entryType:'carrier-payment',description:'Synthetic carrier payment reference · not a bank record',amountCents:125000,currency:'USD',sourceSheet:'Transactions',sourceMatch:'matched',sourceSnapshotId:'SYNTHETIC-READONLY',sourceVersion:1},
  {id:'browser-sheet-row-002',sourceReference:'LEAD-DEMO-002',sourceDate:'2026-10-23',customerLabel:'Demo Lead B',claimReference:'',entryType:'lead',description:'Synthetic intake reference · no client record created',amountCents:0,currency:'USD',sourceSheet:'Leads',sourceMatch:'review',sourceSnapshotId:'SYNTHETIC-READONLY',sourceVersion:1},
  {id:'browser-sheet-row-003',sourceReference:'EXP-DEMO-003',sourceDate:'2026-10-20',customerLabel:'Demo Agency Expense',claimReference:'OCS-DEMO-01477',entryType:'expense',description:'Illustrative expense category · not a transaction',amountCents:7800,currency:'USD',sourceSheet:'Gastos',sourceMatch:'review',sourceSnapshotId:'SYNTHETIC-READONLY',sourceVersion:1},
  {id:'browser-sheet-row-004',sourceReference:'RCPT-DEMO-004',sourceDate:'2026-10-12',customerLabel:'Demo Agency Receipt',claimReference:'OCS-DEMO-01461',entryType:'agency-receipt',description:'Synthetic agency receipt reference · no funds moved',amountCents:42000,currency:'USD',sourceSheet:'Entradas',sourceMatch:'matched',sourceSnapshotId:'SYNTHETIC-READONLY',sourceVersion:1},
  {id:'browser-sheet-row-005',sourceReference:'TX-DEMO-005',sourceDate:'2026-10-18',customerLabel:'Demo Client B',claimReference:'OCS-DEMO-01477',entryType:'check-received',description:'Synthetic check notification · not a bank or payment record',amountCents:0,currency:'USD',sourceSheet:'Transactions',sourceMatch:'review',sourceSnapshotId:'SYNTHETIC-READONLY',sourceVersion:1}
].map((row) => Object.freeze(row)));

function calendarDayNumber(year, monthIndex, day) {
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, monthIndex, day);
  return Math.floor(date.getTime() / 86400000);
}

function sourceCalendarDayNumber(value) {
  const match = typeof value === 'string' && /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return NaN;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ordinal = calendarDayNumber(year, month - 1, day);
  const parsed = new Date(ordinal * 86400000);
  return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day
    ? ordinal
    : NaN;
}

function financeTodayDayNumber(value,timeZone) {
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return NaN;
  try{
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).map(part=>[part.type,part.value]));
    return calendarDayNumber(Number(parts.year),Number(parts.month)-1,Number(parts.day));
  }catch{
    const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'UTC',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date).map(part=>[part.type,part.value]));
    return calendarDayNumber(Number(parts.year),Number(parts.month)-1,Number(parts.day));
  }
}

export function normalizeFinanceDemoClaimOptions(claims = []) {
  const unique = new Map();
  for (const claim of claims) {
    const rawReference = typeof claim?.claimNumber === 'string' && claim.claimNumber.trim()
      ? claim.claimNumber.trim()
      : typeof claim?.ocsId === 'string' ? claim.ocsId.trim() : '';
    const match = /^(OCS-(?:\d{2}-\d{5}|DEMO-\d{5}))(?:CLM-[A-Z0-9-]+)?$/i.exec(rawReference);
    if (!claim?.id || !match) continue;
    const claimNumber = match[1].toUpperCase();
    if (!unique.has(claimNumber)) unique.set(claimNumber, { id: claim.id, claimNumber, clientLabel: claim.clientLabel || claim.clientName || '' });
  }
  return [...unique.values()].map((claim, index) => ({ ...claim, clientLabel: claim.clientLabel || `Claim demo ${index + 1}` }));
}

export function scopeFinanceDemoAnnotations(records = [], agencyId = '') {
  const tenant = typeof agencyId === 'string' ? agencyId.trim() : '';
  if (!tenant) return [];
  return records.filter(record => record?.agencyId === tenant);
}

export function upsertFinanceDemoAnnotation(records = [], agencyId = '', annotation) {
  const tenant = typeof agencyId === 'string' ? agencyId.trim() : '';
  if (!tenant || !annotation || typeof annotation.reference !== 'string' || !annotation.reference.trim()) {
    throw new TypeError('La anotación demo requiere agencia y referencia de origen.');
  }
  const next = { ...annotation, agencyId: tenant };
  return [next, ...records.filter(record => record?.agencyId !== tenant || record.reference !== next.reference)];
}

export function removeFinanceDemoAnnotation(records = [], agencyId = '', reference = '') {
  const tenant = typeof agencyId === 'string' ? agencyId.trim() : '';
  if (!tenant || typeof reference !== 'string' || !reference.trim()) return [...records];
  return records.filter(record => record?.agencyId !== tenant || record.reference !== reference);
}

export function buildFinanceBrowserDemoPage({
  currentMode = 'api',
  reset = true,
  nextCursor = null,
  currentItems = [],
  rows = LOCAL_FINANCE_BROWSER_ROWS,
  pageSize = 3,
} = {}) {
  const parsedOffset = typeof nextCursor === 'string' && /^\d+$/.test(nextCursor) ? Number(nextCursor) : NaN;
  const resetPage = reset || currentMode !== 'browser-demo' || !Number.isSafeInteger(parsedOffset);
  const offset = resetPage ? 0 : parsedOffset;
  const end = offset + pageSize;
  return {
    items: resetPage ? rows.slice(offset, end) : [...currentItems, ...rows.slice(offset, end)],
    nextCursor: end < rows.length ? String(end) : null,
    resetPage,
  };
}

export function isCurrentFinanceMirrorRequest({ request, activeRequest, actor, currentActor, mode, agencyId, currentAgencyId } = {}) {
  return request === activeRequest && actor === currentActor && agencyId === currentAgencyId && mode === 'api';
}

export function filterFinanceBrowserRows({
  rows = LOCAL_FINANCE_BROWSER_ROWS,
  sourceSheet = '',
  query = '',
  filters = {},
  reconciliations = [],
  now = new Date(),
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
} = {}) {
  const normalizedQuery = String(query).trim().toLocaleLowerCase();
  const today = new Date(now);
  const todayDay = financeTodayDayNumber(today,timeZone);
  const dateDays = filters.date === '7d' ? 7 : filters.date === '30d' ? 30 : null;
  const items = rows
    .filter((row) => !sourceSheet || row.sourceSheet === sourceSheet)
    .filter((row) => !filters.type || filters.type === 'all' || row.entryType === filters.type)
    .filter((row) => {
      if (!dateDays) return true;
      const ageDays = todayDay - sourceCalendarDayNumber(row.sourceDate);
      return Number.isFinite(ageDays) && ageDays >= 0 && ageDays <= dateDays;
    })
    .filter((row) => !normalizedQuery || `${row.sourceReference} ${row.customerLabel} ${row.claimReference} ${row.description} ${row.sourceSheet}`.toLocaleLowerCase().includes(normalizedQuery))
    .sort((a, b) => a.sourceDate.localeCompare(b.sourceDate) * (filters.sort === 'oldest' ? 1 : -1))
    .map((row) => {
      const stored = reconciliations.find((item) => item.reference === row.sourceReference);
      return {
        ...row,
        annotation: stored ? {
          claimId: stored.relatedClaim || null,
          note: stored.note || '',
          status: stored.status === 'Asociado · demo' ? 'associated' : stored.status === 'Revisar · demo' ? 'review' : 'pending',
          version: 1
        } : null
      };
    })
    .filter((row) => !filters.match || filters.match === 'all' || (filters.match === 'matched'
      ? row.sourceMatch === 'matched'
      : row.sourceMatch === 'review' || row.annotation?.status === 'review'));
  const summary = {
    total: items.length,
    carrierPaymentsCents: items.filter((row) => row.entryType === 'carrier-payment').reduce((total, row) => total + row.amountCents, 0),
    matchedCount: items.filter((row) => row.sourceMatch === 'matched').length,
    reviewCount: items.filter((row) => row.sourceMatch === 'review' || row.annotation?.status === 'review').length
  };
  return { items, summary };
}
