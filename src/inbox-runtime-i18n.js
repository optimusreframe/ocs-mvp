import {inboxBoardLabels} from './inbox-task-board-view.js';
import{inboxTaskWriteLabels}from'./inbox-task-write-view.js';
const statuses={open:['Abierta','Open'],in_progress:['En curso','In progress'],blocked:['Bloqueada','Blocked'],done:['Completada','Completed'],cancelled:['Cancelada','Cancelled']};
const priorities={low:['Baja','Low'],normal:['Normal','Normal'],high:['Alta','High'],urgent:['Urgente','Urgent priority']};
const operations={create:['crear la tarea','creating the task'],update:['guardar los cambios de la tarea','saving the task changes'],reopen:['reabrir la tarea','reopening the task'],add:['agregar el paso al checklist','adding the checklist step'],step:['actualizar el paso del checklist','updating the checklist step']};
const find=(map,value)=>Object.values(map).find(labels=>labels.includes(value));
// Only recognized operational frames are translated. Captured record titles/dates stay verbatim.
export function translateInboxRuntimeText(text,language,{command=false}={}){
  const i=language==='es'?0:1;
  const board=find(Object.fromEntries(Object.entries(inboxBoardLabels).filter(([key])=>key!=='in_progress')),text);if(board)return board[i];
  const creationUnsent=inboxTaskWriteLabels.creationUnsent;if(creationUnsent.includes(text))return creationUnsent[i];
  const accessHint=inboxTaskWriteLabels.reviewAccess;if(accessHint.includes(text))return accessHint[i];
  if(command){const colon=text.endsWith(':'),frame=colon?text.slice(0,-1):text,recovery=find(inboxTaskWriteLabels,frame);if(recovery)return recovery[i]+(colon?':':'');}
  if(i&&text==='En curso')return 'In progress';
  const row=text.match(/^(Abierta|Open|En curso|In progress|Bloqueada|Blocked|Completada|Completed|Cancelada|Cancelled) · (Baja|Low|Normal|Alta|High|Urgente|Urgent priority)$/);
  if(row)return `${find(statuses,row[1])[i]} · ${find(priorities,row[2])[i]}`;
  const move=text.match(/^(?:Mover a |Move task to )(Abierta|Open|En curso|In progress|Bloqueada|Blocked|Completada|Completed|Cancelada|Cancelled)$/);
  if(move)return `${i?'Move task to ':'Mover a '}${find(statuses,move[1])[i]}`;
  const version=text.match(/^(?:Versión|Version) (\d+)$/);if(version)return `${i?'Version':'Versión'} ${version[1]}`;
  const owner=text.match(/^(?:Responsable|Assignee) ([0-9a-f]{8}) · (.+)$/i);if(owner)return `${i?'Assignee':'Responsable'} ${owner[1]} · ${owner[2]==='Sin fecha límite'||owner[2]==='No due date'?(i?'No due date':'Sin fecha límite'):owner[2]}`;
  if(['Sin responsable · Sin fecha límite','Unassigned · No due date'].includes(text))return i?'Unassigned · No due date':'Sin responsable · Sin fecha límite';
  const required=text.match(/^(.+) · (Requerido|Required)$/);if(required)return `${required[1]} · ${i?'Required':'Requerido'}`;
  const check=text.match(/^(Completar|Desmarcar|Complete step|Uncheck step): (.+)$/);if(check)return `${['Completar','Complete step'].includes(check[1])?(i?'Complete step':'Completar'):(i?'Uncheck step':'Desmarcar')}: ${check[2]}`;
  const lostEs=text.match(/^La respuesta de (.+) pudo perderse\. Reintenta la misma operación; sus campos están bloqueados\.$/),lostEn=text.match(/^The response to (.+) may have been lost\. Retry the same operation; its fields are locked\.$/),lost=lostEs||lostEn;
  if(lost){const action=find(operations,lost[1]);if(action)return i?`The response to ${action[1]} may have been lost. Retry the same operation; its fields are locked.`:`La respuesta de ${action[0]} pudo perderse. Reintenta la misma operación; sus campos están bloqueados.`;}
  const errorEs=text.match(/^No se pudo (guardar la tarea|cargar el workspace) \(HTTP (\d{3})\)\.$/),errorEn=text.match(/^Could not (save the task|load the workspace) \(HTTP (\d{3})\)\.$/),error=errorEs||errorEn;
  if(error){const save=['guardar la tarea','save the task'].includes(error[1]);return i?`Could not ${save?'save the task':'load the workspace'} (HTTP ${error[2]}).`:`No se pudo ${save?'guardar la tarea':'cargar el workspace'} (HTTP ${error[2]}).`;}
  return null;
}
