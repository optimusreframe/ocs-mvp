/** Best-effort operational observation; a sink failure must not rewrite a committed worker outcome. */
export function notifyWorkerObserver(observer, event) {
  try {
    const pending = observer(event);
    if (pending && typeof pending.then === 'function') pending.catch(() => {});
  } catch {}
}
