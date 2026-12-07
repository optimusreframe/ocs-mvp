// Preview responses carry literal Spanish diagnostics. Keep the original available
// alongside translations of known messages and leave unfamiliar source messages intact.
const englishMessages = new Map([
  ['Los policyholders deben incluir al menos un nombre ficticio de hasta 200 caracteres.', 'Policyholders must include at least one fictional name of up to 200 characters.'],
  ['Identificador externo inválido.', 'Invalid external identifier.'],
  ['Versión opaca de origen inválida.', 'Invalid opaque source version.'],
  ['Este registro de origen ya está asociado a una importación previa de la agencia.', 'This source record is already associated with a previous agency import.'],
  ['Fecha de pérdida inválida; usa YYYY-MM-DD.', 'Invalid loss date. Use YYYY-MM-DD.'],
  ['El nombre de la entidad hipotecaria supera el límite permitido.', 'The mortgage lender name exceeds the allowed length.'],
  ['Los datos hipotecarios requieren mapear la entidad hipotecaria.', 'Map the mortgage lender before importing mortgage information.'],
  ['Estado de hipoteca inválido.', 'Invalid mortgage status.'],
  ['Estado escrow inválido.', 'Invalid escrow status.'],
  ['Fecha de verificación de hipoteca inválida; usa YYYY-MM-DD.', 'Invalid mortgage verification date. Use YYYY-MM-DD.'],
  ['Tipo de pérdida incompatible con el catálogo de OCS.', 'The loss type is not supported by the OCS catalog.'],
  ['Región de la propiedad inválida; usa el código de dos letras.', 'Invalid property region. Use the two-letter code.'],
]);

const fieldMessages = [
  [/^Faltan campos: (.+)$/, fields => 'Missing fields: '+fields],
  [/^Campos exceden el límite: (.+)$/, fields => 'Fields exceed the allowed length: '+fields],
  [/^Falta el campo requerido de (client|claim): ([\s\S]+)\.$/, (entity,label) => 'Missing required '+entity+' field: '+label+'.'],
  [/^Valor numérico inválido para ([\s\S]+)\.$/, label => 'Invalid numeric value for '+label+'.'],
  [/^Valor sí\/no inválido para ([\s\S]+); usa true o false\.$/, label => 'Invalid yes/no value for '+label+'. Use true or false.'],
  [/^El rol actual no puede importar el campo ([\s\S]+)\.$/, label => 'The current role cannot import the field '+label+'.'],
  [/^Valor incompatible con el campo ([\s\S]+)\.$/, label => 'The value is incompatible with the field '+label+'.'],
  [/^La versión de origen cambió de (\S+) a (\S+)\. La importación anterior sigue activa; revisa su reversión antes de proponer la nueva versión\.$/,
    (previous,current) => 'The source version changed from '+previous+' to '+current+'. The previous import is still active. Review its reversal before proposing the new version.'],
  [/^Nueva versión de origen (\S+) respecto a (\S+); el lote anterior está revertido y esta revisión requiere una propuesta y aprobación independientes\.$/,
    (current,previous) => 'The source version changed from '+previous+' to '+current+'. The previous batch was reversed. This revision requires a separate proposal and approval.'],
];

const batchStatus = {draft:['Borrador','Draft'],pending:['En revisión','Under review'],applied:['Aplicado','Applied'],reversed:['Revertido','Reversed']};

export function presentStaffImportIssue(issue, english, offset = false) {
  const batch = /^Lote ([a-f0-9-]{36}) · (draft|pending|applied|reversed)$/i.exec(issue);
  if (batch && Object.hasOwn(batchStatus,batch[2])) {
    return {text:(english?'Batch ':'Lote ')+batch[1]+' · '+batchStatus[batch[2]][Number(english)]};
  }
  const repeated = /^(Identificador de origen|Número de expediente) repetido en la fila ([1-9]\d*) del archivo\.$/.exec(issue);
  if (repeated) {
    const field = repeated[1]==='Identificador de origen'?'Source record identifier':'Claim number';
    return {text:english ? field+' also appears in row '+repeated[2]+' of the file.' : issue};
  }
  const duplicate = /^(Identificador externo|Número de claim) duplicado dentro del origen \(filas (\d+(?: y \d+)+)\)\.$/.exec(issue);
  if (duplicate) {
    if (!english) return {text:(offset?'Numeración dentro del lote. ':'')+issue};
    const label = duplicate[1]==='Identificador externo'?'external identifier':'claim number';
    const rows = duplicate[2].split(' y ').join(', ');
    return {text:'Duplicate '+label+' in '+(offset?'batch rows ':'rows ')+rows+'.', original:issue};
  }
  if (!english) return {text:issue};
  if (englishMessages.has(issue)) return {text:englishMessages.get(issue), original:issue};
  for (const [pattern,translate] of fieldMessages) {
    const match = pattern.exec(issue);
    if (match) return {text:translate(...match.slice(1)), original:issue};
  }
  return {text:issue};
}
