const formatters=new Map();
function zoneParts(value,timeZone){
  const date=value instanceof Date?value:new Date(value);
  if(!Number.isFinite(date.getTime()))throw new Error('Fecha inválida para el calendario.');
  let format=formatters.get(timeZone);
  if(!format){format=new Intl.DateTimeFormat('en-US',{timeZone,calendar:'gregory',era:'short',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});formatters.set(timeZone,format);}
  const parts=Object.fromEntries(format.formatToParts(date).filter(part=>part.type!=='literal').map(part=>[part.type,part.value]));
  parts.year=String(parts.era==='BC'?1-Number(parts.year):Number(parts.year)).padStart(4,'0');
  return parts;
}
export function partsAtZone(value,timeZone='UTC'){
  const {year,month,day,hour,minute}=zoneParts(value,timeZone);
  return {year,month,day,hour,minute};
}
export function calendarDateKey(value,timeZone='UTC'){
  const {year,month,day}=partsAtZone(value,timeZone);return `${year}-${month}-${day}`;
}
export function calendarDateTimeInput(value,timeZone='UTC'){
  const {year,month,day,hour,minute}=partsAtZone(value,timeZone);return `${year}-${month}-${day}T${hour}:${minute}`;
}
// setUTCFullYear preserves years0001–0099, unlike Date.UTC's1900 shortcut.
function civilStamp(year,month,day,hour,minute,second=0){const date=new Date(0);date.setUTCFullYear(year,month-1,day);date.setUTCHours(hour,minute,second,0);return date.getTime();}
export function calendarInputToUtc(value,timeZone='UTC'){
  const match=/^((?!0000)\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  const invalid=()=>new Error('Completa una fecha y hora local válida.');
  if(!match)throw invalid();
  const [year,month,day,hour,minute]=match.slice(1).map(Number),target=civilStamp(year,month,day,hour,minute),normalized=new Date(target);
  if(normalized.getUTCFullYear()!==year||normalized.getUTCMonth()+1!==month||normalized.getUTCDate()!==day||hour>23||minute>59)throw invalid();
  // Collect offsets on both sides of nearby transitions, including half-hour
  // changes and whole skipped days. Validate every candidate, then choose the
  // first matching occurrence regardless of the zone's sign or UTC guess.
  const offsets=new Set();
  for(let hours=-48;hours<=48;hours+=6){const sample=target+hours*3600000,p=zoneParts(sample,timeZone);offsets.add(civilStamp(Number(p.year),Number(p.month),Number(p.day),Number(p.hour),Number(p.minute),Number(p.second))-sample);}
  const candidates=[];
  for(const offset of offsets){const instant=target-offset,p=zoneParts(instant,timeZone);if(Number(p.year)===year&&Number(p.month)===month&&Number(p.day)===day&&Number(p.hour)===hour&&Number(p.minute)===minute&&Number(p.second)===0)candidates.push(instant);}
  if(candidates.length){const date=new Date(Math.min(...candidates));if(date.getUTCFullYear()<1||date.getUTCFullYear()>9999)throw invalid();return date.toISOString();}
  throw new Error('La hora seleccionada no existe por el cambio de horario de esta zona. Elige otra hora.');
}
