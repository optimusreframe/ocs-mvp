const key = 'ocs-staff-entry-login-started';
const loginWindowMs = 10 * 60 * 1000;

export function rememberStaffLogin(window) {
  // A timestamp chooses the UI only. The API always verifies the session again.
  window.sessionStorage.setItem(key, String(Date.now()));
}

export function clearStaffLogin(window) {
  try { window.sessionStorage.removeItem(key); } catch {}
}

export function consumeStaffLoginReturn(window, base) {
  const { pathname, hash, search } = window.location;
  if (hash || search || !['/', base, base + 'index.html'].includes(pathname)) return false;
  try {
    const started = Number(window.sessionStorage.getItem(key));
    window.sessionStorage.removeItem(key);
    const elapsed = Date.now() - started;
    return started > 0 && elapsed >= 0 && elapsed < loginWindowMs;
  } catch {
    return false;
  }
}
