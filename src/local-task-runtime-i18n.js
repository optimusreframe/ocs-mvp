const statuses={open:['Abierta','Open'],in_progress:['En progreso','In progress'],blocked:['Bloqueada','Blocked'],done:['Completada','Completed'],cancelled:['Cancelada','Cancelled']};
const priorities={low:['Baja','Low'],normal:['Normal','Normal'],high:['Alta','High'],urgent:['Urgente','Urgent']};
const labels=[['Tarea de agencia','Agency task'],['Tarea de cliente','Client task'],['Claim restringido','Restricted claim'],['Sin fecha','No date'],['Responsable','Assignee'],['Completa la checklist','Complete the checklist']];
const pair=(catalog,value)=>(Object.hasOwn(catalog,value)?catalog[value]:null)||Object.values(catalog).find(values=>values.includes(value));
// Only operational text inside the local persisted Task panel uses this translator.
// Titles/public names are skipped by the caller before this function is reached.
export function translateLocalTaskRuntimeText(text,language){
  const index=language==='es'?0:1;
  const enumLabel=pair(statuses,text)||pair(priorities,text);if(enumLabel)return enumLabel[index];
  if(text==='Responsable demo'||text==='Owner')return index?'Assignee':'Responsable';
  const exact=labels.find(values=>values.includes(text));if(exact)return exact[index];
  const total=text.match(/^(\d+) (?:tarea\(s\)|tasks?) · (?:API local · rol|Local API · role) (Admin|Adjuster|Ajustador|Assistant|Asistente|Accounting|Contabilidad)\.$/);
  if(total){const role=pair({admin:['Admin','Admin'],adjuster:['Ajustador','Adjuster'],assistant:['Asistente','Assistant'],accounting:['Contabilidad','Accounting']},total[2])[index];return index?`${total[1]} task${Number(total[1])===1?'':'s'} · Local API · role ${role}.`:`${total[1]} tarea(s) · API local · rol ${role}.`;}
  const count=text.match(/^(Abierta|Open|En progreso|In progress|Bloqueada|Blocked|Completada|Completed|Cancelada|Cancelled) · (\d+)$/);
  if(count)return `${pair(statuses,count[1])[index]} · ${count[2]}`;
  const metadata=text.match(/^(Tarea de agencia|Agency task|Tarea de cliente|Client task|Claim restringido|Restricted claim|Claim [0-9a-f-]{8,36}) · (.+) · (low|normal|high|urgent|Baja|Low|Normal|Alta|High|Urgente|Urgent)$/i);
  if(metadata){
    const parent=labels.find(values=>values.includes(metadata[1]))?.[index]??metadata[1];
    const due=['Sin fecha','No date'].includes(metadata[2])?(index?'No date':'Sin fecha'):metadata[2];
    const priority=pair(priorities,metadata[3]);
    if(priority)return `${parent} · ${due} · ${priority[index]}`;
  }
  return null;
}
