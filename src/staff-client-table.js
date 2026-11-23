import {projectClientColumnCatalog,projectClientColumnValues} from './staff-client-custom-columns.js';
import {validateStaffClientViewConfiguration,STAFF_CLIENT_VIEW_COLUMNS,isStaffClientCustomColumn} from '../packages/ocs-domain/src/staff-client-views.js';
import {clientTableText} from './staff-client-table-i18n.js';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export function renderStaffClientTable({page,columns=STAFF_CLIENT_VIEW_COLUMNS,sort='name_asc',loading=false,error=false,readVerified=false,filtered=false,current=()=>false,renderActions},document=globalThis.document){
 const el=(tag,className='')=>{const n=document.createElement(tag);if(className)n.className=className;return n},text=key=>clientTableText(key,document.documentElement?.lang);
 const copy=(node,key,aria=false)=>{node.setAttribute('data-staff-client-table-copy',key);node.setAttribute('data-portal-translate','off');if(aria){node.setAttribute('data-staff-client-table-aria','true');node.setAttribute('aria-label',text(key));}else node.textContent=text(key);return node};
 const root=el('div','staff-client-directory-list');root.setAttribute('aria-live','polite');root.setAttribute('aria-busy',String(loading));
 const notice=(key,alert=false)=>{const p=copy(el('p','staff-client-directory-status'),key);p.setAttribute('role',alert?'alert':'status');root.append(p);return root};
 if(loading)return notice('loading');if(error)return notice('readError',true);if(!readVerified||!current())return notice('unavailable',true);
 let selected;try{selected=validateStaffClientViewConfiguration({schemaVersion:columns.some(isStaffClientCustomColumn)?2:1,q:'',status:'all',sort,columns}).columns;}catch{return notice('columnsError',true)}
 if(!page||!Array.isArray(page.items))return notice('readError',true);
 if(Reflect.ownKeys(page.items).length!==page.items.length+1)return notice('readError',true);
 const rows=Array.from({length:page.items.length},(_,index)=>Object.getOwnPropertyDescriptor(page.items,String(index))?.value);
 if(rows.some(item=>!item||typeof item.id!=='string'||!UUID.test(item.id))||new Set(rows.map(item=>item.id.toLowerCase())).size!==rows.length)return notice('readError',true);
 let catalog=[];const requested=selected.filter(isStaffClientCustomColumn).map(k=>k.slice(7));try{if(requested.length){catalog=projectClientColumnCatalog(page.customFieldColumns);for(const row of rows)projectClientColumnValues(row.customFields,catalog,requested)}}catch{return notice('readError',true)}
 if(!rows.length)return notice(filtered?'filteredEmpty':'empty');
 const wrap=copy(el('div','ocs-staff-portfolio-scroll'),'scroll',true);wrap.tabIndex=0;wrap.setAttribute('role','region');
 const table=el('table','ocs-staff-portfolio-table staff-client-table'),caption=copy(el('caption'),'caption'),head=el('thead'),header=el('tr');
 for(const column of [...selected,'actions']){const field=isStaffClientCustomColumn(column)?catalog.find(f=>f.fieldKey===column.slice(7)):null;const th=isStaffClientCustomColumn(column)?field?el('th'):copy(el('th'),'fieldUnavailable'):copy(el('th'),column);if(field){th.textContent=field.label;th.setAttribute('data-portal-translate','off');}th.scope='col';th.setAttribute('scope','col');th.id='ocs-staff-client-h-'+column;if(column==='displayName'&&['name_asc','name_desc'].includes(sort))th.setAttribute('aria-sort',sort==='name_asc'?'ascending':'descending');if(column==='createdAt'&&sort==='newest')th.setAttribute('aria-sort','descending');header.append(th)}
 head.append(header);const body=el('tbody');
 for(const item of rows){const row=el('tr');row.setAttribute('data-client-id',item.id);row.id='ocs-staff-client-row-'+item.id;
  for(const column of selected){const cell=el('td');cell.setAttribute('headers','ocs-staff-client-h-'+column);cell.setAttribute('data-client-column',column);cell.setAttribute('data-portal-translate','off');
   if(isStaffClientCustomColumn(column)){const key=column.slice(7),field=catalog.find(f=>f.fieldKey===key);if(!field||item.customFields===null||!Object.hasOwn(item.customFields,key))copy(cell,'fieldUnavailable');else if(item.customFields[key]===null)copy(cell,'noValue');else if(field.fieldType==='boolean')copy(cell,item.customFields[key]?'yes':'no');else cell.textContent=String(item.customFields[key]);}
   else if(column==='status'&&['active','archived'].includes(item.status))copy(cell,item.status==='active'?'statusActive':'statusArchived');
   else if(column==='email'&&item.email===null)copy(cell,'emailUnavailable');else if(column==='phone'&&item.phone===null)copy(cell,'phoneUnavailable');else cell.textContent=String(item[column]??'');row.append(cell);
  }
  const actions=el('td');actions.setAttribute('headers','ocs-staff-client-h-actions');const reference=el('span','ocs-staff-portfolio-reference');reference.id='ocs-staff-client-ref-'+item.id;reference.setAttribute('data-portal-translate','off');reference.textContent=item.id;
  if(typeof renderActions==='function')actions.append(renderActions(item,reference.id));actions.append(reference);row.append(actions);body.append(row);
 }
 table.append(caption,head,body);wrap.append(table);root.append(wrap);return root;
}
