import test from 'node:test';
import assert from 'node:assert/strict';
import { DomainError } from '../src/errors.js';
import { normalizeClaimNumber, previewClaimImport } from '../src/index.js';

const mapping={sourceRecordId:'id',claimNumber:'claim_no',customerName:'insured',lossDate:'loss_date',lossType:'loss_type',propertyAddress:'address',propertyCity:'city',propertyRegion:'state',propertyPostalCode:'zip'};
const row=(overrides={})=>({id:'SRC-DEMO-1',claim_no:'CW-1001',insured:'Demo Person One',loss_date:'2026-09-18',loss_type:'Water',address:'100 Demo Street',city:'Orlando',state:'FL',zip:'32801',bank_account:'SYNTHETIC-DO-NOT-COPY',...overrides});

test('import preview maps only allowlisted fields and never retains the source payload',()=>{
  const preview=previewClaimImport({rows:[row()],mapping});
  assert.deepEqual(preview.counts,{new_candidate:1,existing_match:0,conflict:0,invalid:0,already_imported:0});
  assert.equal(preview.rows[0].client.displayName,'Demo Person One');
  assert.equal(preview.rows[0].claim.customerName,'Demo Person One');
  assert.equal(preview.rows[0].claim.lossType,'water');
  assert.deepEqual(preview.rows[0].property,{addressLine1:'100 Demo Street',city:'Orlando',region:'FL',postalCode:'32801'});
  assert.deepEqual(preview.rows[0].policyholders,['Demo Person One']);
  assert.equal('bank_account' in preview.rows[0],false);
  assert.equal(JSON.stringify(preview).includes('SYNTHETIC-DO-NOT-COPY'),false);
});

test('import preview carries a validated opaque source revision only as provenance',()=>{
  const versionedMapping={...mapping,sourceVersion:'revision'};
  const preview=previewClaimImport({rows:[row({revision:'rev-2026.11:1',private_revision_note:'synthetic-private'})],mapping:versionedMapping});
  assert.equal(preview.rows[0].sourceVersion,'rev-2026.11:1');
  assert.equal('sourceVersion' in preview.rows[0].claim,false);
  assert.equal(JSON.stringify(preview).includes('synthetic-private'),false);
  assert.equal(previewClaimImport({rows:[row()],mapping:versionedMapping}).rows[0].sourceVersion,null);
  const invalid=previewClaimImport({rows:[row({revision:'bad revision'})],mapping:versionedMapping});
  assert.equal(invalid.rows[0].status,'invalid');
  assert.ok(invalid.rows[0].issues.some((issue)=>issue.includes('Versión opaca de origen inválida')));
});

test('import preview carries only explicitly mapped mortgage metadata and validates its options',()=>{
  const mortgageMapping={...mapping,mortgageLenderName:'lender',mortgageLoanStatus:'loan_status',mortgageEscrowStatus:'escrow_status',mortgageLastVerifiedOn:'verified_on'};
  const preview=previewClaimImport({rows:[row({lender:'Demo Mortgage LLC',loan_status:'active',escrow_status:'escrowed',verified_on:'2026-10-20',bank_account:'SYNTHETIC-PRIVATE'})],mapping:mortgageMapping});
  assert.deepEqual(preview.rows[0].mortgage,{lenderName:'Demo Mortgage LLC',loanStatus:'active',escrowStatus:'escrowed',lastVerifiedOn:'2026-10-20'});
  assert.deepEqual(Object.keys(preview.rows[0].claim).sort(),['claimNumber','customerName','customFieldReview','customFields','lossDate','lossType','region'].sort(),'mortgage values are projected only into the Mortgage scope');
  assert.equal(JSON.stringify(preview).includes('SYNTHETIC-PRIVATE'),false);
  assert.equal(previewClaimImport({rows:[row()],mapping}).rows[0].mortgage,null);
  const invalid=previewClaimImport({rows:[row({lender:'Demo Mortgage LLC',loan_status:'pending'})],mapping:mortgageMapping});
  assert.equal(invalid.rows[0].status,'invalid');
  assert.ok(invalid.rows[0].issues.includes('Estado de hipoteca inválido.'));
  const incomplete=previewClaimImport({rows:[row({loan_status:'active'})],mapping:mortgageMapping});
  assert.equal(incomplete.rows[0].status,'invalid');
  assert.ok(incomplete.rows[0].issues.some(issue=>issue.includes('requieren mapear la entidad hipotecaria')));
});

test('import preview validates tenant custom fields by entity and retains only mapped normalized values',()=>{
  const customFieldDefinitions=[
    {entityType:'client',fieldKey:'room_count',label:'Room count',fieldType:'number',required:false,status:'active',canEdit:true},
    {entityType:'client',fieldKey:'verified_demo',label:'Verified',fieldType:'boolean',required:false,status:'active',canEdit:true},
    {entityType:'claim',fieldKey:'damage_area',label:'Damage area',fieldType:'select',options:['Water','Wind'],required:true,status:'active',canEdit:true},
    {entityType:'claim',fieldKey:'private_note',label:'Restricted note',fieldType:'text',required:false,status:'active',canEdit:false},
    {entityType:'claim',fieldKey:'archived_flag',label:'Archived flag',fieldType:'text',required:true,status:'archived',canEdit:true},
  ];
  const preview=previewClaimImport({
    rows:[row({room_count:'3',is_verified:'false',damage_type:'Water',private_source:'must not be copied',archived_source:'not mapped',bank_balance:'SYNTHETIC-SECRET'})],
    mapping,
    customFieldDefinitions,
    customFieldMapping:{client:{room_count:'room_count',verified_demo:'is_verified'},claim:{damage_area:'damage_type',private_note:'private_source',archived_flag:'archived_source'}},
  });
  assert.equal(preview.counts.invalid,1,'a mapped read-only field cannot silently flow into an import draft');
  assert.deepEqual(preview.rows[0].client.customFields,{room_count:3,verified_demo:false});
  assert.deepEqual(preview.rows[0].claim.customFields,{damage_area:'Water'});
  assert.deepEqual(preview.rows[0].claim.customFieldReview,[{fieldKey:'damage_area',label:'Damage area',fieldType:'select',required:true,canEdit:true,status:'valid',value:'Water'},{fieldKey:'private_note',label:'Restricted note',fieldType:'text',required:false,canEdit:false,status:'read_only',value:'must not be copied'}]);
  assert.equal(preview.rows[0].claim.customFields.private_note,undefined,'read-only values are review-only and never enter staged custom fields');
  assert.equal(preview.rows[0].claim.customFieldReview.find(field=>field.fieldKey==='private_note').value,'must not be copied','the configured role may review but not write this field');
  assert.equal(JSON.stringify(preview).includes('SYNTHETIC-SECRET'),false);
});

test('import preview exposes review values only for visible fields and marks required/type/stale role problems',()=>{
  const customFieldDefinitions=[
    {entityType:'client',fieldKey:'visible_demo',label:'Visible demo',fieldType:'text',required:false,status:'active',classification:'internal',canEdit:true},
    {entityType:'claim',fieldKey:'required_demo',label:'Required demo',fieldType:'select',options:['Water'],required:true,status:'active',classification:'internal',canEdit:false},
  ];
  const preview=previewClaimImport({rows:[row({visible:'Readable value',required:'Wind',hidden:'must not appear'})],mapping,customFieldDefinitions,customFieldMapping:{client:{visible_demo:'visible'},claim:{required_demo:'required',hidden_demo:'hidden'}}});
  assert.equal(preview.rows[0].status,'invalid');
  assert.deepEqual(preview.rows[0].client.customFieldReview,[{fieldKey:'visible_demo',label:'Visible demo',fieldType:'text',required:false,canEdit:true,status:'valid',value:'Readable value'}]);
  assert.deepEqual(preview.rows[0].claim.customFieldReview,[{fieldKey:'required_demo',label:'Required demo',fieldType:'select',required:true,canEdit:false,status:'invalid',value:null}]);
  assert.equal(JSON.stringify(preview).includes('hidden_demo'),false);
  assert.equal(JSON.stringify(preview).includes('must not appear'),false);
  assert.ok(preview.rows[0].issues.some(issue=>issue.includes('no puede importar el campo')));
});

test('import preview accepts the full per-entity custom-field capacity and rejects an over-capacity schema',()=>{
  const fields=(entityType,count)=>Array.from({length:count},(_,index)=>({entityType,fieldKey:`${entityType}_field_${index}`,label:`${entityType} field ${index}`,fieldType:'text',required:false,status:'active',canEdit:true}));
  const withinCapacity=[...fields('client',50),...fields('claim',50)];
  assert.equal(previewClaimImport({rows:[row()],mapping,customFieldDefinitions:withinCapacity}).counts.new_candidate,1);
  assert.throws(()=>previewClaimImport({rows:[row()],mapping,customFieldDefinitions:[...fields('client',51),...fields('claim',49)]}),DomainError);
  assert.throws(()=>previewClaimImport({rows:[row()],mapping,customFieldDefinitions:[...fields('client',49),...fields('claim',51)]}),DomainError);
});

test('import preview blocks missing, non-editable, and type-invalid required custom fields',()=>{
  const customFieldDefinitions=[
    {entityType:'client',fieldKey:'required_client_demo',label:'Required client demo',fieldType:'text',required:true,status:'active',canEdit:true},
    {entityType:'claim',fieldKey:'required_claim_demo',label:'Required claim demo',fieldType:'select',options:['Water'],required:true,status:'active',canEdit:false},
  ];
  const preview=previewClaimImport({rows:[row({required_value:'ok',claim_value:'Wind'})],mapping,customFieldDefinitions,customFieldMapping:{client:{required_client_demo:'required_value'},claim:{required_claim_demo:'claim_value'}}});
  assert.equal(preview.counts.invalid,1);
  assert.ok(preview.rows[0].issues.some((issue)=>issue.includes('no puede importar el campo')));
  const typeInvalid=previewClaimImport({rows:[row({required_value:'',claim_value:'Wind'})],mapping,customFieldDefinitions:customFieldDefinitions.map(field=>({...field,canEdit:true})),customFieldMapping:{client:{required_client_demo:'required_value'},claim:{required_claim_demo:'claim_value'}}});
  assert.equal(typeInvalid.counts.invalid,1);
  assert.ok(typeInvalid.rows[0].issues.some((issue)=>issue.includes('Falta el campo requerido de client')));
  assert.ok(typeInvalid.rows[0].issues.some((issue)=>issue.includes('Valor incompatible con el campo Required claim demo')));
});

test('import preview identifies existing claim numbers and blocks duplicate source rows',()=>{
  const preview=previewClaimImport({rows:[row(),row({id:'SRC-DEMO-2',insured:'Demo Person Two'})],mapping,existingClaims:[{claimNumber:'CW 1001',reference:'OCS-DEMO-01'}]});
  assert.deepEqual(preview.counts,{new_candidate:0,existing_match:0,conflict:2,invalid:0,already_imported:0});
  assert.ok(preview.rows.every((item)=>item.issues.some((issue)=>issue.includes('duplicado dentro del origen'))));
  const existing=previewClaimImport({rows:[row()],mapping,existingClaims:[{claimNumber:'CW 1001',reference:'OCS-DEMO-01'}]});
  assert.equal(existing.rows[0].status,'existing_match');
  assert.equal(existing.rows[0].existingReference,'OCS-DEMO-01');
  assert.equal(existing.importableCount,0);
});

test('import preview never infers client identity from duplicate names, addresses, or phone numbers',()=>{
  const sharedPhone='+1-407-555-0199';
  const duplicateContactRows=[
    row({id:'SRC-DUPLICATE-CONTACT-1',claim_no:'CW-2001',insured:'Alex Demo',address:'42 Synthetic Oak Ave',phone:sharedPhone}),
    row({id:'SRC-DUPLICATE-CONTACT-2',claim_no:'CW-2002',insured:'Alex Demo',address:'42 Synthetic Oak Ave',phone:sharedPhone}),
  ];
  const preview=previewClaimImport({rows:duplicateContactRows,mapping});

  assert.deepEqual(preview.rows.map(({status,client,sourceRecordId})=>({status,clientName:client.displayName,sourceRecordId})),[
    {status:'new_candidate',clientName:'Alex Demo',sourceRecordId:'SRC-DUPLICATE-CONTACT-1'},
    {status:'new_candidate',clientName:'Alex Demo',sourceRecordId:'SRC-DUPLICATE-CONTACT-2'},
  ]);
  assert.ok(preview.rows.every((candidate)=>!('clientMatch' in candidate)&&!('matchedClientId' in candidate)),'same-name/contact records do not acquire a client link');
  assert.equal(JSON.stringify(preview).includes(sharedPhone),false,'phone data is not copied into the preview projection');
  assert.equal(preview.importableCount,2,'the rows remain separate proposals for the later human-reviewed import flow');
});

test('import preview excludes source rows already present in agency lineage',()=>{
  const preview=previewClaimImport({rows:[row(),row({id:'SRC-DEMO-2',claim_no:'CW-1002'})],mapping,previouslyImportedSourceRecordIds:['SRC-DEMO-1']});
  assert.equal(preview.rows[0].status,'already_imported');
  assert.equal(preview.rows[1].status,'new_candidate');
  assert.equal(preview.counts.already_imported,1);
  assert.equal(preview.importableCount,1);
  assert.equal(preview.requiresReview,0);
  assert.ok(preview.rows[0].issues.some((issue)=>issue.includes('importación previa')));
});

test('import preview blocks duplicate external IDs created by field mapping',()=>{
  const preview=previewClaimImport({rows:[row(),row({id:'SRC-DEMO-1',claim_no:'CW-1002'})],mapping});
  assert.deepEqual(preview.counts,{new_candidate:0,existing_match:0,conflict:2,invalid:0,already_imported:0});
  assert.ok(preview.rows.every((item)=>item.issues.some((issue)=>issue.includes('Identificador externo duplicado'))));
});

test('import preview marks missing or invalid required fields for human review',()=>{
  const preview=previewClaimImport({rows:[row({loss_date:'2025-02-29'}),row({id:'SRC-DEMO-3',claim_no:'',address:'',city:'',zip:''})],mapping});
  assert.equal(preview.counts.invalid,2);
  assert.ok(preview.rows[0].issues.some((issue)=>issue.includes('Fecha de pérdida inválida')));
  assert.ok(preview.rows[1].issues.some((issue)=>issue.includes('Faltan campos')));
  assert.equal(preview.requiresReview,2);
});

test('import preview requires a complete property projection and OCS loss type before a row can be applied',()=>{
  const preview=previewClaimImport({rows:[row({id:'SRC-DEMO-2',city:'',zip:''}),row({id:'SRC-DEMO-3',loss_type:'Earthquake',state:'Florida'})],mapping});
  assert.equal(preview.counts.invalid,2);
  assert.ok(preview.rows[0].issues.some((issue)=>issue.includes('propertyCity, propertyPostalCode')));
  assert.ok(preview.rows[1].issues.some((issue)=>issue.includes('Tipo de pérdida incompatible')));
  assert.ok(preview.rows[1].issues.some((issue)=>issue.includes('Región de la propiedad inválida')));
});

test('import preview rejects empty, oversized, malformed source rows and missing mappings',()=>{
  assert.throws(()=>previewClaimImport({rows:[],mapping}),DomainError);
  assert.throws(()=>previewClaimImport({rows:[row()],mapping:null}),DomainError);
  assert.throws(()=>previewClaimImport({rows:[null],mapping}),DomainError);
  assert.throws(()=>previewClaimImport({rows:Array.from({length:1001},()=>row()),mapping}),DomainError);
});

test('public claim number identity distinguishes absent input from the indexed empty string',()=>{
  assert.deepEqual(['Faß1','Fass1','Fa1','-#','☃','', '   ',undefined,null].map(normalizeClaimNumber),
    ['FA1','FASS1','FA1','','',null,null,null,null]);
});

test('claim number comparison follows the tenant index while preserving the submitted number',()=>{
  const check=(value,stored)=>previewClaimImport({rows:[row({claim_no:value})],mapping,
    existingClaims:[{claimNumber:stored,reference:'existing synthetic claim'}]}).rows[0];
  for(const [submitted,stored,status] of [
    ['Faß1','Fass1','new_candidate'],['Faß1','Fa1','existing_match'],
    ['FaSs-1','FASS 1','existing_match'],[1001,'10-01','existing_match'],
  ]){
    const result=check(submitted,stored);
    assert.equal(result.status,status,JSON.stringify([submitted,stored]));
    assert.equal(result.existingReference,status==='existing_match'?'existing synthetic claim':null);
    assert.equal(result.claim.claimNumber,String(submitted));
  }
  const source=['Faß1','Fass1','Fa1'];
  const preview=previewClaimImport({rows:source.map((claim_no,i)=>row({id:'ID-'+i,claim_no})),mapping});
  assert.deepEqual(preview.rows.map(entry=>entry.status),['conflict','new_candidate','conflict']);
  assert.deepEqual(preview.rows.map(entry=>entry.claim.claimNumber),source);
});

test('a present symbol-only claim number participates in the empty tenant index key; a missing claim number stays invalid',()=>{
  const source=['##','☃','  ','',undefined];
  const input=source.map((value,i)=>{
    const data=row({id:'ID-'+i});
    if(value===undefined)delete data.claim_no;else data.claim_no=value;
    return data;
  });
  const alone=previewClaimImport({rows:[input[0]],mapping,existingClaims:[{claimNumber:null},{claimNumber:'   '}]});
  assert.equal(alone.rows[0].status,'new_candidate');assert.equal(alone.rows[0].claim.claimNumber,'##');
  const stored=previewClaimImport({rows:[input[0],...input.slice(2)],mapping,existingClaims:[{claimNumber:'!!!',reference:'synthetic symbols'}]});
  assert.deepEqual(stored.rows.map(entry=>[entry.status,entry.existingReference]),[
    ['existing_match','synthetic symbols'],['invalid',null],['invalid',null],['invalid',null],
  ]);
  const duplicate=previewClaimImport({rows:input,mapping});
  assert.deepEqual(duplicate.rows.map(entry=>entry.status),['conflict','conflict','invalid','invalid','invalid']);
  for(const item of duplicate.rows.slice(0,2))assert.ok(item.issues.some(issue=>issue.includes('(filas 1 y 2)')));
  for(const item of duplicate.rows.slice(2))assert.ok(item.issues.some(issue=>issue.includes('Faltan campos: claimNumber')));
});
