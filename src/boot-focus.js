// Bootstrap owns this transition only; an active authentication gate keeps focus.
export function createBootFocusManager({document, shell, overlay}) {
  let previous = null;
  overlay.tabIndex = -1;
  const available = node => Boolean(node?.isConnected && !node.disabled
    && !node.closest('[inert],[hidden],[aria-hidden="true"]') && node.getClientRects().length);
  return {
    park() {
      const active = document.activeElement;
      if (shell?.contains(active)) previous ||= active;
      if (active === document.body || shell?.contains(active) || overlay.contains(active)) {
        overlay.focus({preventScroll: true});
      }
    },
    restore() {
      const candidate = previous;
      previous = null;
      if (!shell || shell.inert || shell.closest('[hidden],[aria-hidden="true"]')) return;
      const active = document.activeElement;
      // Another gate or the completed action may have chosen a meaningful target.
      if (active && active !== document.body && active !== overlay && available(active)) return;
      const target = available(candidate) ? candidate : [...shell.querySelectorAll('main h1')].find(available);
      if (!available(target)) return;
      if (target.tagName === 'H1' && !target.hasAttribute('tabindex')) target.tabIndex = -1;
      target.focus({preventScroll: true});
    },
  };
}
