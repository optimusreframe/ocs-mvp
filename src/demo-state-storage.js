export function readDemoState(storage, key, defaults, sanitize = () => false) {
  const createDefaults = () => typeof defaults === 'function' ? defaults() : structuredClone(defaults);
  try {
    const parsed = JSON.parse(storage.getItem(key) || 'null');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const state = { ...createDefaults(), ...parsed };
      if (sanitize(state)) {
        try { storage.setItem(key, JSON.stringify(state)); }
        catch { return { state, recovered: false, persistenceFailed: true }; }
      }
      return { state, recovered: false };
    }
  } catch {
    return { state: createDefaults(), recovered: true };
  }
  return { state: createDefaults(), recovered: false };
}

export function writeDemoState(storage, key, state, sanitize = () => {}) {
  try {
    const snapshot = structuredClone(state);
    sanitize(snapshot);
    storage.setItem(key, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

export function clearDemoStateStorage(storage, knownKeys, legacyPrefix = 'ocs-demo-') {
  let snapshot;
  try {
    if (!storage || !Array.isArray(knownKeys)) return false;
    const keys = new Set(knownKeys.filter((key) => typeof key === 'string' && key));
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (typeof key === 'string' && key.startsWith(legacyPrefix)) keys.add(key);
    }
    snapshot = new Map([...keys].map((key) => [key, storage.getItem(key)]));
  } catch {
    return false;
  }
  try {
    for (const key of snapshot.keys()) storage.removeItem(key);
    return true;
  } catch {
    for (const [key, value] of snapshot) {
      try {
        if (value === null) storage.removeItem(key);
        else storage.setItem(key, value);
      } catch { /* preserve the original failure and report that reset did not complete */ }
    }
    return false;
  }
}
