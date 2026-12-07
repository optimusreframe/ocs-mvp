import {isCustomFieldColumn} from '../packages/ocs-domain/src/custom-field-columns.js';
import {projectCustomColumnCatalog,projectCustomColumnValues} from './staff-record-custom-columns.js';
import {claimColumnText} from './staff-claim-column-i18n.js';
import {STAFF_CLAIM_VIEW_COLUMNS,validateStaffClaimViewConfiguration} from '../packages/ocs-domain/src/staff-claim-views.js';
import {captureStaffPortfolioAction} from './staff-portfolio-loader.js';
import {captureStaffPortfolioReadIdentity} from './staff-core-claim-loader.js';
import {personalViewText} from './staff-personal-view-i18n.js';

// This renderer consumes the authorized page only. It never sorts, paginates,
// joins demo records, or treats a saved column choice as a field permission.
export function renderStaffPortfolioTable(context,document=globalThis.document){
 const text=key=>personalViewText(key,document.documentElement?.lang);
 const root=document.createElement('section');root.className='ocs-staff-portfolio-results';root.setAttribute('aria-live','polite');
 const notice=(key,error=false)=>{const p=document.createElement('p');p.textContent=text(key);p.setAttribute('role',error?'alert':'status');root.append(p);return root};
 if(context.staffClaimsLoading)return notice('tableLoading');
 if(context.staffClaimsError||context.staffClaimsPage?.error)return notice('tableReadError',true);
 const who=captureStaffPortfolioReadIdentity(context);
 if(!who||!context.staffCapabilitiesVerified||context.staffClaimsView!=='list'||context.staffClaimsPageReadIdentity&&!context.staffClaimsPageReadIdentity.current())return notice('tableUnavailable',true);
 const configured=context.staffClaimsColumns??STAFF_CLAIM_VIEW_COLUMNS;
 let columns,catalog;const page=context.staffClaimsPage;
 try{columns=validateStaffClaimViewConfiguration({schemaVersion:2,q:'',status:'',sort:'updated_desc',clientId:null,columns:configured}).columns;catalog=projectCustomColumnCatalog(page?.customFieldColumns??[])}catch{return notice('tableColumnsError',true)}
 const customKeys=columns.filter(isCustomFieldColumn).map(column=>column.slice(7));
 try{if(customKeys.length)for(const row of page?.items??[])projectCustomColumnValues(row.customFields,catalog,customKeys)}catch{return notice('tableReadError',true)}
 const customCopy=(node,key)=>{node.setAttribute('data-staff-claim-column-copy',key);node.setAttribute('data-portal-translate','off');node.textContent=claimColumnText(key,document.documentElement?.lang)};
 if(!page?.items?.length)return notice(context.staffClaimsQuery||context.staffClaimsStatus||context.staffClaimsClientFilter?'tableFilteredEmpty':'tableEmpty');
 const canAct=captureStaffPortfolioAction(context),wrap=document.createElement('div');wrap.className='ocs-staff-portfolio-scroll';wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label',text('tableScroll'));
 const table=document.createElement('table');table.className='ocs-staff-portfolio-table staff-claim-table';const caption=document.createElement('caption');caption.textContent=text('tableCaption');
 const head=document.createElement('thead'),header=document.createElement('tr');
 for(const column of [...columns,'tableActions']){
  const th=document.createElement('th');th.scope='col';th.id='ocs-staff-portfolio-h-'+column;if(isCustomFieldColumn(column)){const field=catalog.find(f=>f.fieldKey===column.slice(7));th.setAttribute('data-portal-translate','off');if(field)th.textContent=field.label;else customCopy(th,'fieldUnavailable')}else th.textContent=text(column);
  if(column==='lossDate'&&['loss_date_asc','loss_date_desc'].includes(context.staffClaimsSort))th.setAttribute('aria-sort',context.staffClaimsSort==='loss_date_asc'?'ascending':'descending');
  if(column==='clientName'&&context.staffClaimsSort==='client_asc')th.setAttribute('aria-sort','ascending');header.append(th);
 }
 head.append(header);const body=document.createElement('tbody');
 for(const claim of page.items){
  const row=document.createElement('tr');row.dataset.staffClaimRow=claim.id;
  for(const column of columns){const cell=document.createElement('td');cell.setAttribute('headers','ocs-staff-portfolio-h-'+column);cell.setAttribute('data-portal-translate','off');if(isCustomFieldColumn(column)){const key=column.slice(7),field=catalog.find(f=>f.fieldKey===key),value=claim.customFields?.[key];if(!field||value===undefined)customCopy(cell,'fieldUnavailable');else if(value===null)customCopy(cell,'noValue');else if(typeof value==='boolean')customCopy(cell,value?'yes':'no');else cell.textContent=String(value)}else cell.textContent=String(column==='claimNumber'?(claim.claimNumber??claim.id):claim[column]??'');row.append(cell);}
  const actions=document.createElement('td');actions.setAttribute('headers','ocs-staff-portfolio-h-tableActions');
  const reference=document.createElement('span');reference.id='ocs-staff-portfolio-ref-'+claim.id;reference.className='ocs-staff-portfolio-reference';reference.setAttribute('data-portal-translate','off');reference.textContent=claim.claimNumber??claim.id;
  const open=document.createElement('button');open.type='button';open.className='btn';open.textContent=text('tableOpen');open.dataset.staffClaimOpen=claim.id;open.setAttribute('aria-describedby',reference.id);
  open.addEventListener('click',()=>{if(who.current()&&canAct()&&context.staffCapabilitiesVerified)void context.loadStaffClaimDetail(claim.id,claim.clientId)});actions.append(open,reference);row.append(actions);body.append(row);
 }
 table.append(caption,head,body);wrap.append(table);root.append(wrap);return root;
}
