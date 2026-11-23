const failures = new WeakMap();
// Unknown or externally forged error properties never authorize destructive cleanup.
export function pooledTransactionAllowsRollbackCleanup(error) {
  const state = error && (typeof error === 'object' || typeof error === 'function') ? failures.get(error) : null;
  return Boolean(state && !state.commitAttempted && state.rollbackConfirmed);
}

function rememberFailure(error, commitAttempted, rollbackConfirmed) {
  if (error && (typeof error === 'object' || typeof error === 'function')) {
      const prior = failures.get(error);
      failures.set(error, Object.freeze({
        commitAttempted: commitAttempted || Boolean(prior?.commitAttempted),
        rollbackConfirmed: rollbackConfirmed && (prior ? prior.rollbackConfirmed : true),
      }));
    }
}

/** Run one transaction and never return a pooled client whose rollback is uncertain. */
export async function withPooledTransaction(pool, operation) {
  if (!pool || typeof pool.connect !== 'function' || typeof operation !== 'function') {
    throw new TypeError('Pooled transaction requires a pool and callback.');
  }
  const client = await pool.connect();
  let transactionMayBeOpen = false;
  let discardClient = false;
  let commitAttempted = false;
  let rollbackConfirmed = false;
  try {
    transactionMayBeOpen = true;
    await client.query('BEGIN');
    const value = await operation(client);
    commitAttempted = true;
    await client.query('COMMIT');
    transactionMayBeOpen = false;
    return value;
  } catch (error) {
    if (transactionMayBeOpen) {
      try { await client.query('ROLLBACK'); rollbackConfirmed = true; }
      catch { discardClient = true; }
    }
    rememberFailure(error, commitAttempted, rollbackConfirmed);
    throw error;
  } finally {
    try { client.release(discardClient); }
    catch (error) { rememberFailure(error, commitAttempted, rollbackConfirmed); throw error; }
  }
}
