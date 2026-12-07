import { isCustomValuesPath, customValuesResponse } from './staff-record-custom-values.js';

export async function requestJson(fetchImpl, agencyId, path, headers = {}, signal) {
  const response = await fetchImpl(path, {
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    headers: { ...headers, accept: 'application/json', 'x-ocs-agency-id': agencyId },
    ...(signal ? { signal } : {}),
  });
  if(isCustomValuesPath(path))return customValuesResponse(response);
  if (response.status === 401) throw Object.assign(new Error('La sesión expiró. Vuelve a iniciar sesión.'), { status: 401 });
  if (response.status === 403) throw Object.assign(new Error(path.startsWith('/v1/client-views') ? 'Tu rol no tiene permiso para leer vistas personales de clientes en esta agencia.' : path.startsWith('/v1/claim-views') ? 'Tu rol no tiene permiso para leer vistas personales de claims en esta agencia.' : path.includes('/approvals') ? 'Tu rol no tiene permiso para consultar propuestas en esta agencia.' : path.includes('/role-capabilities') ? 'Tu rol no tiene permiso para administrar la configuración de roles.' : path.includes('/custom-fields') ? 'Tu rol no tiene permiso para administrar los campos configurables de esta agencia.' : path.includes('/documents') ? 'Tu rol no tiene permiso para leer documentos en esta agencia.' : path.includes('/notes') ? 'Tu rol no tiene permiso para leer notas en esta agencia.' : path.includes('/calendar/') ? 'Tu rol no tiene permiso para leer el calendario en esta agencia.' : path.startsWith('/v1/tasks') ? 'Tu rol no tiene permiso para leer tareas en esta agencia.' : path.startsWith('/v1/clients/') ? 'Tu rol no tiene permiso para leer el perfil del cliente en esta agencia.' : path.startsWith('/v1/carrier') ? 'Tu rol no tiene permiso para leer aseguradoras en esta agencia.' : 'Tu rol no tiene permiso para leer claims en esta agencia.'), { status: 403 });
  if (response.status === 404) throw Object.assign(new Error(path.startsWith('/v1/client-views') ? 'La vista de clientes no existe o está fuera del alcance de tu rol.' : path.startsWith('/v1/claim-views') ? 'La vista de claims no existe o está fuera del alcance de tu rol.' : path.includes('/documents') ? 'El documento o expediente no existe o está fuera del alcance de tu rol.' : path.includes('/notes') ? 'La nota o el claim no existe o está fuera del alcance de tu rol.' : path.includes('/calendar/') ? 'La cita no existe o está fuera del alcance de tu rol.' : path.startsWith('/v1/tasks') ? 'La tarea no existe o está fuera del alcance de tu rol.' : path.startsWith('/v1/clients/') ? 'El cliente no existe o está fuera del alcance de tu rol.' : path.startsWith('/v1/carrier') ? 'La aseguradora no existe o está fuera del alcance de tu rol.' : 'El claim no existe o está fuera del alcance de tu rol.'), { status: 404 });
  if (!response.ok) throw Object.assign(new Error(path.startsWith('/v1/client-views') ? `No se pudo cargar la vista de clientes (HTTP ${response.status}).` : `No se pudo cargar el workspace (HTTP ${response.status}).`), { status: response.status });
  if(path.startsWith('/v1/client-views')){try{return await response.json();}catch{throw new Error('La vista de clientes no pasó la validación del cliente.');}}
  if(path.startsWith('/v1/claim-views')){try{return await response.json();}catch{throw new Error('La vista de claims no pasó la validación del cliente.');}}
  return response.json();
}
