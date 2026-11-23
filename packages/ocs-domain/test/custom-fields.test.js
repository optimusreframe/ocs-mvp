import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCustomFieldValue, projectCustomFieldDefinition, validateCustomFieldDefinition } from '../src/custom-fields.js';

const base={entityType:'client',fieldKey:'adjuster_ref',label:'Adjuster reference',fieldType:'text',options:[],required:false,readRoles:['adjuster','assistant'],writeRoles:['adjuster'],sortOrder:10};

test('custom field definitions normalize safe typed metadata and enforce edit roles are a subset of read roles',()=>{
  assert.deepEqual(validateCustomFieldDefinition({...base,label:'  Adjuster reference  '}),{...base,label:'Adjuster reference',classification:'restricted',readRoles:['adjuster','assistant'],writeRoles:['adjuster'],status:'active'});
  assert.throws(()=>validateCustomFieldDefinition({...base,writeRoles:['accounting']}),{code:'CUSTOM_FIELD_WRITE_SCOPE_INVALID'});
});

test('select fields require unique bounded options and other types reject options',()=>{
  assert.deepEqual(validateCustomFieldDefinition({...base,fieldType:'select',options:['Roof','Water']}).options,['Roof','Water']);
  assert.throws(()=>validateCustomFieldDefinition({...base,fieldType:'select',options:[]}),{code:'CUSTOM_FIELD_OPTIONS_REQUIRED'});
  assert.throws(()=>validateCustomFieldDefinition({...base,fieldType:'select',options:['Water',' water ']}),{code:'CUSTOM_FIELD_OPTIONS_DUPLICATE'});
  assert.throws(()=>validateCustomFieldDefinition({...base,fieldType:'date',options:['2026-01-01']}),{code:'CUSTOM_FIELD_OPTIONS_NOT_ALLOWED'});
});

test('custom field keys, roles, type, label, and order are validated',()=>{
  for(const patch of [{fieldKey:'Title'},{fieldKey:'a'},{fieldType:'formula'},{label:'  '},{readRoles:['superadmin']},{sortOrder:-1}]){
    assert.throws(()=>validateCustomFieldDefinition({...base,...patch}));
  }
});

test('role projections hide fields and omit access policy details from ordinary roles',()=>{
  const field={id:'field-1',...validateCustomFieldDefinition(base),version:1};
  assert.equal(field.classification,'restricted');
  assert.equal(projectCustomFieldDefinition(field,'adjuster'),null);
  assert.equal(projectCustomFieldDefinition({...field,classification:undefined},'adjuster'),null,'missing classification fails closed for ordinary roles');
  assert.equal(projectCustomFieldDefinition({...field,classification:'unrecognized'},'adjuster'),null,'unrecognized classification fails closed for ordinary roles');
  const visibleField={...field,classification:'sensitive'};
  assert.equal(projectCustomFieldDefinition(visibleField,'accounting'),null);
  const adjuster=projectCustomFieldDefinition(visibleField,'adjuster');
  assert.equal(adjuster.fieldKey,'adjuster_ref');
  assert.equal(Object.hasOwn(adjuster,'readRoles'),false);
  assert.equal(Object.hasOwn(adjuster,'writeRoles'),false);
  assert.deepEqual(projectCustomFieldDefinition({...field,status:'archived'},'adjuster'),null);
  assert.deepEqual(projectCustomFieldDefinition({...field,status:'archived'},'agency_admin').writeRoles,['adjuster']);
  assert.throws(()=>validateCustomFieldDefinition({...base,classification:'public'}),{code:'CUSTOM_FIELD_CLASSIFICATION_INVALID'});
});

test('custom field values are type checked and required values cannot be cleared',()=>{
  assert.equal(normalizeCustomFieldValue({fieldType:'text',required:false},'  Demo value  '),'Demo value');
  assert.equal(normalizeCustomFieldValue({fieldType:'date',required:true},'2026-10-24'),'2026-10-24');
  assert.equal(normalizeCustomFieldValue({fieldType:'boolean',required:true},false),false);
  assert.equal(normalizeCustomFieldValue({fieldType:'select',required:true,options:['Roof','Water']},'Roof'),'Roof');
  assert.throws(()=>normalizeCustomFieldValue({fieldType:'date',required:true},'2026-02-30'),{code:'CUSTOM_FIELD_VALUE_INVALID'});
  assert.throws(()=>normalizeCustomFieldValue({fieldType:'number',required:true},Infinity),{code:'CUSTOM_FIELD_VALUE_INVALID'});
  assert.throws(()=>normalizeCustomFieldValue({fieldType:'select',required:true,options:['Roof']},'Other'),{code:'CUSTOM_FIELD_VALUE_INVALID'});
  assert.throws(()=>normalizeCustomFieldValue({fieldType:'text',required:true},null),{code:'CUSTOM_FIELD_VALUE_REQUIRED'});
});
