import {personalViewText} from './staff-personal-view-i18n.js';
const copy={
 note:['Sólo tú puedes ver estas vistas. No cambian tus permisos. Puedes mostrar hasta 10 campos configurables por vista.','Only you can see these views. They do not change your permissions. You can show up to 10 custom fields per view.'],
 title:['Vistas personales de clientes','Personal client views'],
 current:['Las nuevas vistas usan los filtros actuales de clientes.','New views use the current client filters.'],
 applied:['Vista aplicada al directorio actual.','View applied to the current directory.'],
 displayName:['Nombre del cliente','Client name'],email:['Correo','Email'],phone:['Teléfono','Phone number'],createdAt:['Fecha de creación','Created at'],
};
export const clientPersonalViewText=(key,language=globalThis.document?.documentElement?.lang)=>copy[key]?.[language==='en'?1:0]??personalViewText(key,language);
export function translateClientPersonalViewText(value,language){const pair=Object.values(copy).find(pair=>pair.includes(value));return pair?.[language==='en'?1:0]??null;}
