import { consumeStaffLoginReturn } from './staff-login-return.js';

const publicPortal = !import.meta.env.DEV && window.location.hash === '#portal';
const publicMitigation = !import.meta.env.DEV && window.location.hash === '#mitigation';

if (!import.meta.env.DEV) {
  // Switching realm requires a fresh document; demo globals must never follow a customer.
  window.addEventListener('hashchange', () => {
    if ((window.location.hash === '#portal') !== publicPortal || (window.location.hash === '#mitigation') !== publicMitigation) window.location.reload();
  });
}

if (consumeStaffLoginReturn(window, import.meta.env.BASE_URL)) {
  window.location.replace(import.meta.env.BASE_URL + 'staff.html');
} else if (publicMitigation) {
  document.title = 'OCS · Portal Mitigation';
  document.body.className = 'ocs-public-mitigation';
  const main = document.createElement('main');
  main.className = 'ocs-mitigation-root';
  const heading = document.createElement('h1');
  heading.textContent = 'Portal Mitigation';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = 'Cargando… · Loading…';
  main.append(heading, status);
  document.body.replaceChildren(main);
  try {
    const { mountPublicMitigation } = await import('./mitigation-public-entry.js');
    mountPublicMitigation(main);
  } catch {
    status.textContent = 'No se pudo abrir el portal. · The portal could not be opened.';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Reintentar · Retry';
    retry.addEventListener('click', () => window.location.reload());
    main.append(retry);
  }
} else if (publicPortal) {
  document.title = 'OCS · Portal';
  document.body.className = 'ocs-public-portal';
  const main = document.createElement('main');
  main.className = 'ocs-portal-root';
  const heading = document.createElement('h1');
  heading.textContent = 'Portal';
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent = 'Cargando… · Loading…';
  main.append(heading, status);
  document.body.replaceChildren(main);
  try {
    const { mountPublicPortal } = await import('./portal-public-entry.js');
    mountPublicPortal(main);
  } catch {
    status.textContent = 'No se pudo abrir el portal. · The portal could not be opened.';
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Reintentar · Retry';
    retry.addEventListener('click', () => window.location.reload());
    main.append(retry);
  }
} else {
  for (const inert of document.querySelectorAll('script[data-ocs-shell-script]')) {
    const script = document.createElement('script');
    script.textContent = inert.textContent;
    inert.replaceWith(script);
  }
  document.body.classList.remove('ocs-entry-pending');
  await import('./demo-bootstrap.js');
}
