/* nadelab: keep what's typed in a form when the tab is hidden, closed, or reloaded.
   Saves to localStorage on every edit and again on visibilitychange/pagehide. Never saves passwords. */
window.Drafts = (() => {
  const PREFIX = 'nadelab:draft:';
  const live = {};
  const read = (k) => { try { return JSON.parse(localStorage.getItem(PREFIX + k) || '{}'); } catch { return {}; } };
  const write = (k, o) => { try { Object.keys(o).length ? localStorage.setItem(PREFIX + k, JSON.stringify(o)) : localStorage.removeItem(PREFIX + k); } catch {} };
  const fields = (root) => [...root.querySelectorAll('input, select, textarea')]
    .filter((el) => el.id && !['password', 'hidden', 'submit', 'button'].includes(el.type) && !('noDraft' in el.dataset));

  /** Restore saved values into root's fields, then keep saving them. Re-binding a scope replaces the old binding. */
  function bind(root, scope) {
    if (live[scope]) live[scope].unbind();
    const saved = read(scope);
    for (const el of fields(root)) if (saved[el.id] != null && saved[el.id] !== el.value) el.value = saved[el.id];
    const save = () => {
      if (!root.isConnected) return;
      const o = {};
      for (const el of fields(root)) if (el.value !== (el.defaultValue ?? '')) o[el.id] = el.value;
      write(scope, o);
    };
    const onVis = () => { if (document.visibilityState === 'hidden') save(); };
    root.addEventListener('input', save);
    root.addEventListener('change', save);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('pagehide', save);
    const unbind = () => {
      root.removeEventListener('input', save); root.removeEventListener('change', save);
      document.removeEventListener('visibilitychange', onVis); window.removeEventListener('pagehide', save);
      delete live[scope];
    };
    return (live[scope] = { save, unbind });
  }

  /** Forget saved values (all of a scope, or only some field ids) once they've been submitted. */
  function clear(scope, ids) {
    if (!ids) return write(scope, {});
    const o = read(scope); ids.forEach((id) => delete o[id]); write(scope, o);
  }

  return { bind, clear };
})();
