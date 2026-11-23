export function importClientOptionLabel(client) {
  const displayName=typeof client?.displayName==='string'&&client.displayName.trim()?client.displayName.trim():'Cliente demo sin nombre';
  const id=typeof client?.id==='string'?client.id.trim():'';
  return id?`${displayName} · ID ${id} · existente en agencia demo`:`${displayName} · ID no disponible · selección deshabilitada`;
}
