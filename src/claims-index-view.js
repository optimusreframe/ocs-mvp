export function sortClaimRows(tbody, direction = 'asc') {
  if (!tbody) return;
  const sortDirection = direction === 'desc' ? -1 : 1;
  const rows = [...tbody.querySelectorAll('tr')].filter((row) => row.cells.length && !row.hasAttribute('data-claim-group-heading'));
  rows.sort((a, b) => sortDirection * (a.cells[0]?.innerText || '').localeCompare(b.cells[0]?.innerText || '', undefined, { sensitivity: 'base', numeric: true }));
  rows.forEach((row) => tbody.append(row));
}

export function applyClaimGroupingView({ tbody, group, headerCount, lossTypeLabel, stageLabel, direction = 'asc' }) {
  if (!tbody) return;
  tbody.querySelectorAll('tr[data-claim-group-heading]').forEach((row) => row.remove());
  if (!group) return;

  const columnIndex = group === 'loss' ? 2 : 4;
  const rows = [...tbody.rows].filter((row) => row.cells.length && !row.hasAttribute('data-claim-group-heading'));
  const header = group === 'loss' ? lossTypeLabel : stageLabel;
  const sortDirection = direction === 'desc' ? -1 : 1;
  rows.sort((a, b) => {
    const left = a.cells[columnIndex]?.innerText.trim() || 'Sin valor';
    const right = b.cells[columnIndex]?.innerText.trim() || 'Sin valor';
    return left.localeCompare(right, undefined, { sensitivity: 'base', numeric: true })
      || sortDirection * (a.cells[0]?.innerText || '').localeCompare(b.cells[0]?.innerText || '', undefined, { sensitivity: 'base', numeric: true });
  });

  let previous = null;
  for (const row of rows) {
    const value = row.cells[columnIndex]?.innerText.trim() || 'Sin valor';
    if (value !== previous) {
      const heading = document.createElement('tr');
      heading.dataset.claimGroupHeading = 'true';
      const cell = document.createElement('th');
      cell.scope = 'rowgroup';
      cell.colSpan = headerCount;
      cell.textContent = `${header} · ${value}`;
      heading.append(cell);
      tbody.insertBefore(heading, row);
      previous = value;
    }
  }
}

export function applyClaimPaginationView({ tbody, pager, page = 1, pageSize = 3 }) {
  if (!tbody) return { page: 1, pages: 1, filteredCount: 0 };
  const rows = [...tbody.querySelectorAll('tr')].filter((row) => !row.hasAttribute('data-claim-group-heading'));
  const filtered = rows.filter((row) => row.dataset.claimFilterHidden !== 'true');
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(Math.max(1, page || 1), pages);
  const start = (currentPage - 1) * pageSize;
  const filteredIndex = new Map(filtered.map((row, index) => [row, index]));
  rows.forEach((row) => {
    const index = filteredIndex.get(row);
    const pageHidden = index !== undefined && (index < start || index >= start + pageSize);
    row.dataset.pageHidden = String(pageHidden);
    row.hidden = row.dataset.claimFilterHidden === 'true' || pageHidden;
  });
  tbody.querySelectorAll('tr[data-claim-group-heading]').forEach((heading) => {
    let next = heading.nextElementSibling;
    let hasVisibleClaim = false;
    while (next && !next.hasAttribute('data-claim-group-heading')) {
      if (!next.hidden) hasVisibleClaim = true;
      next = next.nextElementSibling;
    }
    heading.hidden = !hasVisibleClaim;
  });
  const summary = pager?.querySelector('.smalltxt');
  if (summary) summary.textContent = `Showing ${filtered.length ? start + 1 : 0}–${Math.min(start + pageSize, filtered.length)} of ${filtered.length} · Page ${currentPage} of ${pages} · Demo`;
  const buttons = [...(pager?.querySelectorAll('button') || [])];
  const previous = buttons.find((button) => button.textContent.trim() === '‹');
  const next = buttons.find((button) => button.textContent.trim() === '›');
  if (previous) previous.disabled = currentPage <= 1;
  if (next) next.disabled = currentPage >= pages;
  buttons.filter((button) => /^\d+$/.test(button.textContent.trim())).forEach((button) => {
    const buttonPage = Number(button.textContent.trim());
    button.hidden = buttonPage > pages;
    button.classList.toggle('primary', buttonPage === currentPage);
  });
  return { page: currentPage, pages, filteredCount: filtered.length };
}
