export function createSharedAsyncOperation(operation) {
  if (typeof operation !== 'function') throw new TypeError('operation must be a function');
  let pending = null;

  return (...args) => {
    if (pending) return pending;
    let result;
    try {
      result = operation(...args);
    } catch (error) {
      result = Promise.reject(error);
    }
    const current = Promise.resolve(result).finally(() => {
      if (pending === current) pending = null;
    });
    pending = current;
    return current;
  };
}
