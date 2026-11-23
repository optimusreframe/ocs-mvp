const candidate=(value,sourcePage=1)=>Object.freeze({value,confidence:0.98,sourcePage});

/** Fixed fictional values for demonstrating human-reviewed extraction without reading a file or calling a model. */
export const SYNTHETIC_POLICY_EXTRACTION_CANDIDATES=Object.freeze({
  client:Object.freeze({displayName:candidate('Taylor Demo Policyholder'),email:candidate('taylor@example.invalid'),phone:candidate('+1-202-555-0108')}),
  property:Object.freeze({addressLine1:candidate('1200 Demo Palm Avenue'),city:candidate('Orlando'),region:candidate('FL'),postalCode:candidate('32801')}),
  policy:Object.freeze({carrierName:candidate('Demo Mutual Insurance'),policyNumber:candidate('OCS-DEMO-PL-2048'),effectiveDate:candidate('2026-01-01'),expirationDate:candidate('2027-01-01')}),
  mortgage:Object.freeze({lenderName:candidate('Demo Mortgage Servicing'),loanStatus:candidate('active'),escrowStatus:candidate('escrowed')}),
  claim:Object.freeze({lossType:candidate('water'),lossDate:candidate('2026-10-10')}),
});

export function populateSyntheticPolicyCandidates(form){
  if(!form||typeof form.querySelectorAll!=='function')return 0;
  let populated=0;
  for(const input of form.querySelectorAll('[data-candidate-group]')){
    const value=SYNTHETIC_POLICY_EXTRACTION_CANDIDATES[input.dataset?.candidateGroup]?.[input.dataset?.candidateName];
    if(!value)continue;
    const row=input.closest?.('.local-policy-candidate-field');
    const confidence=row?.querySelector?.('[name="confidence"]');
    const sourcePage=row?.querySelector?.('[name="sourcePage"]');
    if(!row||!confidence||!sourcePage)continue;
    input.value=value.value;
    confidence.value=String(value.confidence);
    sourcePage.value=String(value.sourcePage);
    populated+=1;
  }
  return populated;
}
