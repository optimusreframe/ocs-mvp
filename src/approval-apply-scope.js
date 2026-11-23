export function approvalMutationAgencyMatches(expectedAgencyId, currentAgencyId) {
  return Boolean(expectedAgencyId && expectedAgencyId === currentAgencyId);
}

export async function runScopedApprovalApply({ expectedScope, getCurrentScope, mutate, apply, onError, onStale, onFinally } = {}) {
  const isCurrent = () => typeof getCurrentScope === 'function' && expectedScope === getCurrentScope();
  try {
    let result;
    try {
      result = await mutate();
    } catch (error) {
      if (!isCurrent()) {
        onStale?.({ committed: false, error });
        return { status: 'stale' };
      }
      onError?.(error);
      return { status: 'failed', error };
    }

    if (!isCurrent()) {
      onStale?.({ committed: true, result });
      return { status: 'stale', committed: true, result };
    }

    try {
      await apply?.(result);
    } catch (error) {
      if (!isCurrent()) {
        onStale?.({ committed: true, result, error });
        return { status: 'stale', committed: true, result, error };
      }
      onError?.(error);
      return { status: 'failed', committed: true, result, error };
    }
    if (!isCurrent()) {
      onStale?.({ committed: true, result });
      return { status: 'stale', committed: true, result };
    }
    return { status: 'applied', result };
  } finally {
    if (isCurrent()) onFinally?.();
  }
}
