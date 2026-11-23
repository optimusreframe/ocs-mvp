import {clientPersonalViewText} from './staff-client-personal-view-i18n.js';
const copy={
 fieldUnavailable:['Campo no disponible','Field unavailable'],noValue:['Sin valor','No value'],yes:['Sí','Yes'],no:['No','No'],
 caption:['Clientes autorizados cargados','Loaded authorized clients'],actions:['Acciones','Actions'],scroll:['Tabla de clientes; desplaza horizontalmente para ver todas las columnas','Client table; scroll horizontally to see all columns'],
 loading:['Cargando clientes autorizados…','Loading authorized clients…'],readError:['No se pudo leer la tabla de clientes. Reintenta la lectura.','The client table could not be read. Retry the read.'],unavailable:['La tabla de clientes no está autorizada o cambió. Actualiza la lectura.','The client table is unauthorized or has changed. Refresh the read.'],columnsError:['La selección de columnas de clientes no es válida. Revisa la vista.','The client column selection is invalid. Review the view.'],empty:['Aún no hay clientes visibles para tu rol.','There are no clients visible to your role yet.'],filteredEmpty:['No hay clientes que coincidan con estos filtros.','No clients match these filters.'],
 emailUnavailable:['Correo no disponible para este rol','Email unavailable for this role'],phoneUnavailable:['Teléfono no disponible para este rol','Phone number unavailable for this role'],statusActive:['Activo','Active'],statusArchived:['Archivado','Archived'],open:['Ver perfil','View profile'],edit:['Editar','Edit'],remove:['Eliminar','Delete'],
};
export const clientTableText=(key,language=globalThis.document?.documentElement?.lang)=>copy[key]?.[language==='en'?1:0]??clientPersonalViewText(key,language);
// Only marked table interface copy changes language. Record values and UUIDs
// remain literal, and other modules keep their own status grammar.
export function refreshStaffClientTableLabels(root,language){
 const nodes=[...(root?.getAttribute?.('data-staff-client-table-copy')?[root]:[]),...(root?.querySelectorAll?.('[data-staff-client-table-copy]')??[])];
 for(const node of nodes){const key=node.getAttribute?.('data-staff-client-table-copy');if(!key||!Object.hasOwn(copy,key)&&!['displayName','email','phone','status','createdAt'].includes(key))continue;const label=clientTableText(key,language);if(node.getAttribute('data-staff-client-table-aria')==='true')node.setAttribute('aria-label',label);else node.textContent=label;}
}
