import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const demo=readFileSync(resolve(root,'src/full-demo.js'),'utf8')+'\n'+readFileSync(resolve(root,'src/finance-mirror-view.js'),'utf8');
const financeFixtures=readFileSync(resolve(root,'src/finance-browser-demo-state.js'),'utf8');
const financeWorkspace=readFileSync(resolve(root,'src/finance-annotation-workspace.js'),'utf8');
const financeClient=readFileSync(resolve(root,'src/finance-annotation-client.js'),'utf8');
const accessSource=readFileSync(resolve(root,'src/local-finance-access.js'),'utf8');
const {buildFinanceBrowserDemoPage,filterFinanceBrowserRows,isCurrentFinanceMirrorRequest,LOCAL_FINANCE_BROWSER_ROWS,normalizeFinanceDemoClaimOptions,scopeFinanceDemoAnnotations,upsertFinanceDemoAnnotation,removeFinanceDemoAnnotation}=await import('./finance-browser-demo-state.js');

test('unavailable local API exposes only clearly synthetic, read-only finance rows to the local Admin demo',()=>{
  assert.match(demo,/localActiveCapabilitiesStatus==='unavailable'&&state\.roleDemo==='Admin'\)\{loadLocalFinanceBrowserDemo\(reset\);return\}/);
  assert.match(financeFixtures,/sourceReference:'TX-DEMO-001'/);
  assert.match(financeFixtures,/sourceReference:'LEAD-DEMO-002'/);
  assert.match(financeFixtures,/sourceReference:'EXP-DEMO-003'/);
  assert.match(financeFixtures,/sourceReference:'RCPT-DEMO-004'/);
  assert.match(financeFixtures,/sourceSnapshotId:'SYNTHETIC-READONLY'/);
  assert.match(demo,/no hay conexión a Sheets/);
  assert.match(demo,/fuente de solo lectura sin conexión/);
  assert.match(demo,/\(!error\.status\|\|\(error\.status>=500&&error\.status<=599\)\)&&state\.roleDemo==='Admin'&&localActiveCapabilitiesStatus==='ready'&&localApiHasCapability\('finance\.read'\)\)\{loadLocalFinanceBrowserDemo\(reset\);return\}/);
});

test('the Sheets read-only snapshot code is loaded only after opening the Finance module',()=>{
  assert.doesNotMatch(demo,/import\s*\{[^}]*\}\s*from\s*['"]\.\/finance-browser-demo-state\.js['"]/);
  assert.match(demo,/function ensureFinanceBrowserDemoState\(\)[\s\S]*?import\('\.\/finance-browser-demo-state\.js'\)/);
  assert.match(demo,/async function loadLocalFinanceMirror\(reset=true\)\{[\s\S]*?await ensureFinanceBrowserDemoState\(\)/);
  assert.match(demo,/if\(!screen\.isConnected\|\|document\.querySelector\('\.screen\.active'\)!==screen\)return/,'a late module load must not mutate a screen the user already left');
});

test('switching to the synthetic finance snapshot invalidates pending API page responses',()=>{
  assert.match(demo,/function loadLocalFinanceBrowserDemo\(reset=true\)\{[\s\S]*?localFinanceMirror\.request\+\+;localFinanceMirror\.mode='browser-demo'/);
  assert.match(demo,/if\(!financeBrowserDemoState\.isCurrentFinanceMirrorRequest\(\{request,activeRequest:localFinanceMirror\.request,actor,currentActor:localApiDemoActor\(\),mode:localFinanceMirror\.mode,agencyId,currentAgencyId:currentFinanceDemoAgencyId\(\)\}\)\)return/);
});

test('finance source/filter changes reset paging and fence late API pages by request, actor, and mode',()=>{
  assert.match(demo,/const source=event\.target\.closest\?\.\('#accounting \[data-finance-source\]'/);
  assert.match(demo,/const filter=event\.target\.closest\?\.\('#accounting \[data-finance-filter\]'/);
  assert.match(demo,/localFinanceMirror\.sourceSheet=source\.value;void loadLocalFinanceMirror\(true\)/);
  assert.match(demo,/localFinanceMirror\.localFilter\[filter\.dataset\.financeFilter\]=filter\.value;void loadLocalFinanceMirror\(true\)/);
  const current={request:8,activeRequest:8,actor:'admin-a',currentActor:'admin-a',agencyId:'agency-a',currentAgencyId:'agency-a',mode:'api'};
  assert.equal(isCurrentFinanceMirrorRequest(current),true);
  assert.equal(isCurrentFinanceMirrorRequest({...current,request:7}),false,'a late page from a previous filter/source is stale');
  assert.equal(isCurrentFinanceMirrorRequest({...current,actor:'admin-a',currentActor:'admin-b'}),false,'role/actor changes fence the response');
  assert.equal(isCurrentFinanceMirrorRequest({...current,currentAgencyId:'agency-b'}),false,'agency changes fence the response even when the demo actor is unchanged');
  assert.equal(isCurrentFinanceMirrorRequest({...current,mode:'browser-demo'}),false,'a page cannot overwrite the synthetic fallback');
});

test('finance read-model and annotation overlays are invalidated when the active agency changes',()=>{
  assert.match(demo,/localFinanceMirror\.agencyId!==agencyId\)\{clearFinanceMirrorForAgencyChange\(localFinanceMirror,agencyId\)/);
  assert.match(demo,/agencyId,currentAgencyId:currentFinanceDemoAgencyId\(\)/);
  assert.match(demo,/localFinanceMirror\.agencyId=currentFinanceDemoAgencyId\(\)/);
  assert.match(accessSource,/export function clearFinanceMirrorForAgencyChange\(mirror, agencyId\)/);
});

test('local reconciliation notes use browser storage and never mutate the source mirror',()=>{
  assert.match(demo,/upsertFinanceDemoAnnotation\(state\.reconciliations,agencyId,record\)/);
  assert.match(demo,/Anotación guardada solo en localStorage · fuente de solo lectura sin conexión/);
  assert.match(demo,/removeFinanceDemoAnnotation\(state\.reconciliations,agencyId,item\.sourceReference\)/);
  assert.match(demo,/Anotación eliminada localmente · fila sintética intacta/);
  assert.match(demo,/¿Eliminar la anotación local de \$\{item\.sourceReference\}\? La fila fuente seguirá intacta\./);
});

test('finance claim association options always show a safe public claim reference',()=>{
  assert.match(financeWorkspace,/claimReference\(claim\)\} · \$\{claim\.clientLabel \|\| claim\.clientName \|\| 'Cliente demo'/);
  assert.doesNotMatch(demo,/new Option\(`\$\{claim\.claimNumber\} · \$\{claim\.clientLabel\}`/);
});

test('finance demo annotations persist the claim id so the selected association survives reload',()=>{
  assert.match(demo,/relatedClaim:claim\?\.id\|\|''/);
  assert.match(financeWorkspace,/claimSelect\.value = restorePending \? pending\.payload\.claimId \|\| '' : item\.annotation\?\.claimId \|\| ''/);
  assert.doesNotMatch(demo,/relatedClaim:claim\?\.claimNumber/);
});

test('finance API annotation retries reuse an uncertain attempt and redact it when access is denied',()=>{
  assert.match(demo,/import\('\.\/finance-annotation-workspace\.js'\)/);
  assert.match(financeWorkspace,/createFinanceAnnotationAttempt\(\{ current, \.\.\.input \}\)/);
  assert.match(financeWorkspace,/mirror\.pendingAnnotationUncertain = true/);
  assert.match(financeWorkspace,/Reintenta exactamente la misma anotación para resolverla sin duplicados/);
  assert.match(financeWorkspace,/pendingAnnotationUncertain && current && !financeAnnotationAttemptMatchesRow\(current, input\)/);
  assert.match(financeWorkspace,/pendingAnnotationAttempt = null;\s*mirror\.pendingAnnotationUncertain = false/);
  assert.match(demo,/la fuente permanece intacta/);
  assert.match(financeClient,/idempotency-key/);
});

test('the browser demo filters the source snapshot and exposes paginated synthetic rows',()=>{
  assert.match(demo,/financeBrowserDemoState\.filterFinanceBrowserRows\(\{rows:financeBrowserDemoState\.LOCAL_FINANCE_BROWSER_ROWS/);
  assert.match(demo,/localFinanceMirror\.demoFilteredItems=rows/);
  assert.match(demo,/financeBrowserDemoState\.buildFinanceBrowserDemoPage\(\{currentMode,reset,nextCursor:localFinanceMirror\.nextCursor,currentItems:localFinanceMirror\.items,rows,pageSize:localFinanceMirror\.pageSize\}\)/);
  assert.match(demo,/data-finance-source/);
  assert.match(demo,/data-finance-filter/);
  assert.match(demo,/data-finance-search-apply/);
});

test('finance browser fixtures expose all four synthetic sheets as read-only data',()=>{
  const counts=Object.fromEntries(['Leads','Transactions','Gastos','Entradas'].map((sheet)=>[sheet,filterFinanceBrowserRows({sourceSheet:sheet}).items.length]));
  assert.deepEqual(counts,{Leads:1,Transactions:2,Gastos:1,Entradas:1});
  assert.equal(filterFinanceBrowserRows().summary.total,5);
  assert.ok(LOCAL_FINANCE_BROWSER_ROWS.every((row)=>row.sourceSnapshotId==='SYNTHETIC-READONLY'&&Object.isFrozen(row)));
});

test('finance browser search, reconciliation filter and sort are stable and do not mutate source rows',()=>{
  const before=structuredClone(LOCAL_FINANCE_BROWSER_ROWS);
  const transactions=filterFinanceBrowserRows({sourceSheet:'Transactions',filters:{sort:'oldest'}});
  assert.deepEqual(transactions.items.map((row)=>row.sourceReference),['TX-DEMO-005','TX-DEMO-001']);
  const reconciled=filterFinanceBrowserRows({filters:{match:'matched'}});
  assert.equal(reconciled.summary.total,2);
  const found=filterFinanceBrowserRows({query:'EXP-DEMO-003'});
  assert.deepEqual(found.items.map((row)=>row.sourceSheet),['Gastos']);
  assert.deepEqual(LOCAL_FINANCE_BROWSER_ROWS,before);
});

test('finance browser date windows use an injected current day and include the seven-day boundary',()=>{
  const result=filterFinanceBrowserRows({sourceSheet:'Transactions',filters:{date:'7d'},now:new Date('2026-10-31T16:00:00Z')});
  assert.deepEqual(result.items.map((row)=>row.sourceReference),['TX-DEMO-001']);
});

test('finance seven-day window includes the calendar boundary across the autumn DST change',()=>{
  const previousTimezone=process.env.TZ;
  process.env.TZ='America/New_York';
  try{
    const rows=[
      {...LOCAL_FINANCE_BROWSER_ROWS[0],id:'dst-boundary',sourceReference:'DST-BOUNDARY',sourceDate:'2026-11-01'},
      {...LOCAL_FINANCE_BROWSER_ROWS[0],id:'too-old',sourceReference:'TOO-OLD',sourceDate:'2026-10-31'},
    ];
    const result=filterFinanceBrowserRows({rows,filters:{date:'7d'},now:new Date('2026-11-08T06:30:00Z')});
    assert.deepEqual(result.items.map((row)=>row.sourceReference),['DST-BOUNDARY']);
  }finally{
    if(previousTimezone===undefined)delete process.env.TZ;else process.env.TZ=previousTimezone;
  }
});

test('finance date windows exclude future and invalid source dates',()=>{
  const rows=[
    {...LOCAL_FINANCE_BROWSER_ROWS[0],id:'future',sourceReference:'FUTURE-DEMO',sourceDate:'2026-11-01'},
    {...LOCAL_FINANCE_BROWSER_ROWS[0],id:'invalid',sourceReference:'INVALID-DEMO',sourceDate:'not-a-date'},
    LOCAL_FINANCE_BROWSER_ROWS[0],
  ];
  const result=filterFinanceBrowserRows({rows,filters:{date:'7d'},now:new Date('2026-10-31T16:00:00Z')});
  assert.deepEqual(result.items.map((row)=>row.sourceReference),['TX-DEMO-001']);
});

test('finance fallback date windows follow the selected device zone across midnight',()=>{
  const rows=[
    {...LOCAL_FINANCE_BROWSER_ROWS[0],id:'zone-today',sourceReference:'ZONE-TODAY',sourceDate:'2026-10-30'},
    {...LOCAL_FINANCE_BROWSER_ROWS[0],id:'zone-boundary',sourceReference:'ZONE-BOUNDARY',sourceDate:'2026-10-23'},
    {...LOCAL_FINANCE_BROWSER_ROWS[0],id:'zone-future',sourceReference:'ZONE-FUTURE',sourceDate:'2026-10-31'},
  ];
  const result=filterFinanceBrowserRows({rows,filters:{date:'7d'},now:new Date('2026-10-31T00:30:00Z'),timeZone:'America/Los_Angeles'});
  assert.deepEqual(result.items.map(row=>row.sourceReference),['ZONE-TODAY','ZONE-BOUNDARY'],'the device-local date is October 30 before UTC midnight');
});

test('finance browser annotations resolve by stable source reference and keep source rows read-only',()=>{
  const result=filterFinanceBrowserRows({
    sourceSheet:'Transactions',
    reconciliations:[{reference:'TX-DEMO-001',relatedClaim:'claim-id-demo',note:'Review later',status:'Asociado · demo'}]
  });
  const associated=result.items.find((row)=>row.sourceReference==='TX-DEMO-001');
  assert.deepEqual(associated.annotation,{claimId:'claim-id-demo',note:'Review later',status:'associated',version:1});
  assert.equal(associated.sourceReference,'TX-DEMO-001');
  assert.equal(associated.sourceSnapshotId,'SYNTHETIC-READONLY');
});

test('browser-demo finance annotations are isolated by agency and legacy unscoped rows stay hidden',()=>{
  const legacy={id:'legacy',reference:'TX-DEMO-001',note:'Unscoped legacy note'};
  const agencyA={id:'a',agencyId:'agency-a',reference:'TX-DEMO-001',note:'Agency A note'};
  const agencyB={id:'b',agencyId:'agency-b',reference:'TX-DEMO-001',note:'Agency B note'};
  const records=[legacy,agencyA,agencyB];
  assert.deepEqual(scopeFinanceDemoAnnotations(records,'agency-a'),[agencyA]);
  assert.deepEqual(scopeFinanceDemoAnnotations(records,'agency-b'),[agencyB]);
  assert.deepEqual(scopeFinanceDemoAnnotations(records,''),[]);
  const updated=upsertFinanceDemoAnnotation(records,'agency-a',{id:'a2',reference:'TX-DEMO-001',note:'Updated A'});
  assert.deepEqual(scopeFinanceDemoAnnotations(updated,'agency-a').map(row=>row.note),['Updated A']);
  assert.deepEqual(scopeFinanceDemoAnnotations(updated,'agency-b'),[agencyB]);
  assert.equal(updated.includes(legacy),true,'legacy rows are preserved but never assigned to a tenant');
  const deleted=removeFinanceDemoAnnotation(updated,'agency-a','TX-DEMO-001');
  assert.deepEqual(scopeFinanceDemoAnnotations(deleted,'agency-a'),[]);
  assert.deepEqual(scopeFinanceDemoAnnotations(deleted,'agency-b'),[agencyB]);
  assert.equal(deleted.includes(legacy),true);
});

test('finance browser fallback wires agency scope into reconciliation reads and mutations',()=>{
  assert.match(demo,/scopeFinanceDemoAnnotations\(state\.reconciliations,currentFinanceDemoAgencyId\(\)\)/);
  assert.match(demo,/item=>item\.agencyId===currentFinanceDemoAgencyId\(\)&&item\.reference===row\.dataset\.sourceRow/);
  assert.match(demo,/record\.agencyId===agencyId&&record\.reference===item\.sourceReference/);
  assert.match(demo,/agencyId,reference:item\.sourceReference/);
  assert.match(demo,/removeFinanceDemoAnnotation\(state\.reconciliations,agencyId,item\.sourceReference\)/);
});

test('switching an API page failure to the synthetic source discards API rows and opaque cursors',()=>{
  const result=buildFinanceBrowserDemoPage({
    currentMode:'api',reset:false,nextCursor:'eyJwYWdlIjoyfQ==',
    currentItems:[{id:'api-row',sourceReference:'API-ONLY'}],
    rows:LOCAL_FINANCE_BROWSER_ROWS,pageSize:3,
  });
  assert.equal(result.resetPage,true);
  assert.deepEqual(result.items.map((row)=>row.sourceReference),['TX-DEMO-001','LEAD-DEMO-002','EXP-DEMO-003']);
  assert.equal(result.nextCursor,'3');
});

test('synthetic pagination appends only with a valid numeric cursor and resets malformed offsets',()=>{
  const first=buildFinanceBrowserDemoPage({currentMode:'browser-demo',reset:false,nextCursor:'3',currentItems:LOCAL_FINANCE_BROWSER_ROWS.slice(0,3),rows:LOCAL_FINANCE_BROWSER_ROWS,pageSize:3});
  assert.equal(first.resetPage,false);
  assert.deepEqual(first.items.map((row)=>row.sourceReference),['TX-DEMO-001','LEAD-DEMO-002','EXP-DEMO-003','RCPT-DEMO-004','TX-DEMO-005']);
  assert.equal(first.nextCursor,null);
  const malformed=buildFinanceBrowserDemoPage({currentMode:'browser-demo',reset:false,nextCursor:'NaN',currentItems:[{id:'stale'}],rows:LOCAL_FINANCE_BROWSER_ROWS,pageSize:3});
  assert.equal(malformed.resetPage,true);
  assert.deepEqual(malformed.items.map((row)=>row.sourceReference),['TX-DEMO-001','LEAD-DEMO-002','EXP-DEMO-003']);
});

test('finance fallback review filters and counts include locally reviewed source matches like the API mirror',()=>{
  const reconciliations=[{reference:'TX-DEMO-001',relatedClaim:'claim-id-demo',note:'Needs a person to verify',status:'Revisar · demo'}];
  const review=filterFinanceBrowserRows({filters:{match:'review'},reconciliations});
  assert.deepEqual(review.items.map((row)=>row.sourceReference),['TX-DEMO-001','LEAD-DEMO-002','EXP-DEMO-003','TX-DEMO-005']);
  assert.equal(review.summary.reviewCount,4);
  const matched=filterFinanceBrowserRows({filters:{match:'matched'},reconciliations});
  assert.deepEqual(matched.items.map((row)=>row.sourceReference),['TX-DEMO-001','RCPT-DEMO-004']);
  assert.equal(filterFinanceBrowserRows({reconciliations}).summary.reviewCount,4);
  assert.equal(LOCAL_FINANCE_BROWSER_ROWS.find((row)=>row.sourceReference==='TX-DEMO-001').sourceMatch,'matched');
});

test('finance fallback claim options strip legacy demo suffixes and deduplicate public references',()=>{
  const options=normalizeFinanceDemoClaimOptions([
    {id:'claim-a',ocsId:'OCS-26-01482CLM-8842015'},
    {id:'claim-b',ocsId:'OCS-26-01477CLM-7710362'},
    {id:'claim-a-duplicate',ocsId:'OCS-26-01482'},
    {id:'claim-invalid',ocsId:'not-a-public-claim-reference'}
  ]);
  assert.deepEqual(options,[
    {id:'claim-a',claimNumber:'OCS-26-01482',clientLabel:'Claim demo 1'},
    {id:'claim-b',claimNumber:'OCS-26-01477',clientLabel:'Claim demo 2'}
  ]);
});

test('finance filter state is assigned through DOM properties, not interpolated into HTML',()=>{
  assert.match(demo,/const query=oldFilters\.querySelector\('\[data-finance-search\]'\);query\.value=localFinanceMirror\.query/);
  assert.match(demo,/oldFilters\.querySelector\('\[data-finance-source\]'\)\.value=localFinanceMirror\.sourceSheet/);
  assert.doesNotMatch(demo,/oldFilters\.innerHTML=`[^`]*localFinanceMirror\.query/);
});

test('active Accounting mirror resumes only after its role capabilities are ready',()=>{
  assert.match(demo,/if\(localActiveCapabilitiesStatus==='loading'\)\{localFinanceMirror\.request\+\+;localFinanceMirror\.actor=actor;localFinanceMirror\.items=\[\];localFinanceMirror\.nextCursor=null;localFinanceMirror\.loading=true;localFinanceMirror\.error='';[\s\S]*?renderLocalFinanceMirror\(\);return\}/);
  assert.match(demo,/window\.addEventListener\('ocs:local-capabilities-ready',event=>\{if\(event\.detail\?\.role!==state\.roleDemo\|\|localActiveCapabilitiesStatus!=='ready'\)return;[\s\S]*?document\.querySelector\('\.screen\.active'\)\?\.id==='accounting'\)void loadLocalFinanceMirror\(true\)/);
  assert.match(demo,/localActiveCapabilitiesStatus==='loading'\?'Verificando permisos locales…':'Cargando filas sintéticas…'/);
  assert.match(demo,/No se pudieron verificar los permisos locales\. El mirror financiero permanece oculto\./);
});

test('a denied Finance read clears stale source rows and permits only one scoped recovery read',()=>{
  assert.match(demo,/async function refreshLocalActiveCapabilitiesAfterDenial\(deniedPath=''\)/);
  assert.match(demo,/const resource=deniedPath\.startsWith\('\/v1\/finance\/source-rows'\)\?'finance-source-rows':deniedPath\.startsWith\('\/v1\/finance\/'\)\?'finance':undefined/);
  assert.match(demo,/if\(response\.status===403&&\(!automationRequest\|\|currentAutomation\)\)await refreshLocalActiveCapabilitiesAfterDenial\(path\)/);
  assert.match(demo,/if\(active==='accounting'&&event\.detail\?\.role===state\.roleDemo&&event\.detail\?\.resource==='finance-source-rows'\)\{[\s\S]*?clearFinanceMirrorForDeniedAccess\(localFinanceMirror,actor,state\.roleDemo\)/);
  assert.match(demo,/event\.detail\?\.refreshed&&localApiHasCapability\('finance\.read'\)&&localFinanceDeniedRecoveryContext!==recoveryContext/);
  assert.match(demo,/La lectura del mirror fue denegada\. Los datos se ocultaron; puedes reintentar la lectura\./);
  assert.match(demo,/localFinanceMirror\.loaded=true;localFinanceDeniedRecoveryContext=''/);
});
