const claimDetailAccessRules=Object.freeze({
  tasks:Object.freeze({read:['tasks.read'],write:'tasks.write',createWithoutRead:true}),
  documents:Object.freeze({read:['documents.read'],write:'documents.write',createWithoutRead:true}),
  propertyPolicy:Object.freeze({read:['clients.read']}),
  mortgages:Object.freeze({read:['clients.read']}),
  notes:Object.freeze({read:['notes.read'],write:'notes.write',createWithoutRead:true}),
  activity:Object.freeze({read:['claims.read','activity.read']}),
  email:Object.freeze({read:['claims.read']}),
  phone:Object.freeze({read:['claims.read']}),
  workflow:Object.freeze({read:['claims.read']}),
  customFields:Object.freeze({read:['claims.read']}),
});

export function claimScreenAccessDecision(role, claimsReadDecision, isDevelopment) {
  if (isDevelopment) return ['allowed', 'denied'].includes(claimsReadDecision) ? claimsReadDecision : 'unavailable';
  if (role === 'Admin') return 'allowed';
  return ['Adjuster', 'Assistant'].includes(role) ? 'allowed' : 'denied';
}

export function claimDetailReadCapabilities(tab){
  return claimDetailAccessRules[tab]?.read||[];
}

export function claimDetailWriteCapability(tab){
  return claimDetailAccessRules[tab]?.write||'';
}

export function canReadClaimDetail(tab,hasCapability,accessPolicy){
  const rule=claimDetailAccessRules[tab];
  return Boolean(rule&&Array.isArray(rule.read)&&rule.read.length>0&&rule.read.every(hasCapability)&&(tab!=='mortgages'||accessPolicy?.mortgageVisibility==='visible'));
}

export function canCreateClaimDetail(tab,hasCapability){
  const rule=claimDetailAccessRules[tab];
  return Boolean(rule?.createWithoutRead&&rule.write&&hasCapability(rule.write));
}

export function canAccessClaimDetail(tab,hasCapability,accessPolicy){
  return canReadClaimDetail(tab,hasCapability,accessPolicy)||canCreateClaimDetail(tab,hasCapability);
}
