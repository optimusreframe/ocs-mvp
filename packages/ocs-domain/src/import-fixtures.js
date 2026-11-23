// Fixed fictitious rows for the local Import Center walkthrough.
// This module is never a service adapter and contains no real source records.
export function syntheticImportRows(source='ClaimWizard'){
  const prefix=source==='ClaimWizard'?'CW':source==='Airtable'?'AT':'GS';
  return [
    {record_id:`${prefix}-DEMO-001`,source_version:'rev-1',claim_number:'CW-260001',customer_name:'Sofia Rivera · demo',policyholders:['Sofia Rivera · demo'],loss_date:'2026-09-18',loss_type:'Water',property_address:'100 Demo Street',property_city:'Orlando',state:'FL',postal_code:'32801'},
    {record_id:`${prefix}-DEMO-002`,source_version:'rev-3',claim_number:'CW-260002',customer_name:'Jordan Sample · demo',policyholders:['Jordan Sample · demo','Taylor Sample · demo'],loss_date:'2026-10-02',loss_type:'Wind',property_address:'200 Example Avenue',property_city:'Tampa',state:'FL',postal_code:'33602'},
    {record_id:`${prefix}-DEMO-003`,source_version:'rev-3-copy',claim_number:'CW-260002',customer_name:'Jordan Sample · demo',policyholders:['Jordan Sample · demo','Taylor Sample · demo'],loss_date:'2026-10-02',loss_type:'Wind',property_address:'200 Example Avenue',property_city:'Tampa',state:'FL',postal_code:'33602'},
    {record_id:`${prefix}-DEMO-004`,source_version:'rev-2',claim_number:'CW-260004',customer_name:'Casey Fiction · demo',policyholders:['Casey Fiction · demo','Morgan Fiction · demo'],loss_date:'2025-02-28',loss_type:'Fire',property_address:'40 Sample Lane',property_city:'Sanford',state:'FL',postal_code:'32771'},
  ];
}
