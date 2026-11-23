// Keep unlisted nodes in their existing prefix, as appending the listed nodes
// would, but never detach the direct child that contains keyboard focus.
export function orderChildrenPreservingFocus(parent, ordered) {
  const current = [...parent.childNodes];
  const listed = new Set(ordered);
  if (listed.size !== ordered.length || ordered.some(node => node.parentNode !== parent)) {
    throw new TypeError('Ordered nodes must be unique direct children.');
  }
  const desired = [...current.filter(node => !listed.has(node)), ...ordered];
  const active = parent.ownerDocument.activeElement;
  const anchor = active && desired.find(node => node === active || node.contains?.(active));
  const place = (from, until, reference) => {
    for (let i = from; i >= until; i--) {
      const node = desired[i];
      if (node.nextSibling !== reference) parent.insertBefore(node, reference);
      reference = node;
    }
  };
  if (anchor) {
    const index = desired.indexOf(anchor);
    place(index - 1, 0, anchor);
    place(desired.length - 1, index + 1, null);
  } else {
    place(desired.length - 1, 0, null);
  }
}
