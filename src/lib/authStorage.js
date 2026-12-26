/**
 * Session storage for supabase-js. In-app browsers (Instagram on iPhone) may erase localStorage while the
 * page is open: the site then looks signed in, but every request goes out without the session. The copy in
 * memory keeps the open page working and puts the value back.
 */
export function createAuthStorage(getStore = () => window.localStorage, target = typeof window === 'undefined' ? null : window) {
  const memory = new Map();
  const attempt = (action) => {
    try {
      return action(getStore());
    } catch {
      return null; // storage is switched off or full
    }
  };
  // Another tab signed out or cleared the storage: forget the copy as well.
  target?.addEventListener?.('storage', (event) => {
    if (event.key === null) memory.clear();
    else if (event.newValue === null) memory.delete(event.key);
  });
  return {
    getItem(key) {
      const stored = attempt((store) => store.getItem(key));
      if (stored !== null) {
        memory.set(key, stored);
        return stored;
      }
      const copy = memory.get(key) ?? null;
      if (copy !== null) attempt((store) => store.setItem(key, copy));
      return copy;
    },
    setItem(key, value) {
      memory.set(key, value);
      attempt((store) => store.setItem(key, value));
    },
    removeItem(key) {
      memory.delete(key);
      attempt((store) => store.removeItem(key));
    },
  };
}
