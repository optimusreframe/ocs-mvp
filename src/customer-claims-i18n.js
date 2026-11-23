const ENGLISH = new Map([
  ['Buscar y filtrar claims del cliente', 'Search and filter this client’s claims'],
  ['Buscar claims', 'Search claims'],
  ['Número, cliente, etapa o región', 'Number, client, stage, or region'],
  ['Estado', 'Status'],
  ['Todos', 'All'],
  ['Abiertos', 'Open'],
  ['Cerrados', 'Closed'],
  ['Ordenar', 'Sort'],
  ['Actualizados recientemente', 'Recently updated'],
  ['Fecha de pérdida · reciente', 'Loss date · newest'],
  ['Fecha de pérdida · antigua', 'Loss date · oldest'],
  ['Aplicar filtros', 'Apply filters'],
]);

export function translateCustomerClaimsText(value, locale = 'es') {
  if (typeof value !== 'string' || !/^en(?:-|$)/i.test(String(locale))) return value;
  return ENGLISH.get(value) ?? value;
}
