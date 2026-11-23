// The global language observer delegates to the lazy Claim view without loading its catalog.
const bindings=new WeakMap(),selector='[data-staff-claim-preparation-locale]';
export function registerStaffClaimCreateLocale(section,handlers){bindings.set(section,handlers)}
const owner=node=>node?.closest?.(selector)??node?.parentElement?.closest?.(selector);
export function localizeStaffClaimCreateTextNode(node,locale){return bindings.get(owner(node))?.text(node,locale)??false}
export function localizeStaffClaimCreateAttributes(element,locale){return bindings.get(owner(element))?.attributes(element,locale)??false}
export function refreshStaffClaimCreateLabels(root,locale){
 const parent=owner(root);
 for(const section of new Set([...(parent?[parent]:[]),...(root?.querySelectorAll?.(selector)??[])]))bindings.get(section)?.section(section,locale);
}
