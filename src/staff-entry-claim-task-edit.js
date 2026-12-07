import { setTaskAssigneeChoiceLabel, taskAssigneeChoiceLabel } from './task-assignee-reference.js';
import { taskReadAssigneeLabel } from './task-read-reference.js';
import { projectClaimTaskReadPage,projectBoundTaskReadRecord } from './staff-task-read-reference.js';

const priorities = { low:['Baja','Low'], normal:['Normal','Normal'], high:['Alta','High'], urgent:['Urgente','Urgent'] };
const utcInput = value => value ? new Date(value).toISOString().slice(0,-1) : '';

function deadline(value, original, badInput) {
  if (badInput) throw Error('Invalid deadline');
  if (!value) return original === null ? {} : {dueAt:null};
  const parts = /^(\d{4}-\d\d-\d\dT\d\d:\d\d)(?::(\d\d)(?:\.(\d{1,3}))?)?$/.exec(value);
  if (!parts) throw Error('Invalid UTC deadline');
  const instant = parts[1]+':'+(parts[2]??'00')+'.'+(parts[3]??'').padEnd(3,'0')+'Z';
  if (!Number.isFinite(Date.parse(instant)) || new Date(instant).toISOString()!==instant) throw Error('Invalid UTC deadline');
  // An unchanged display must not rewrite the stored timestamp, even if the API
  // serialized it with a different offset or the database holds microseconds.
  return original && Date.parse(original)===Date.parse(instant) ? {} : {dueAt:instant};
}

export function claimTaskEditor({client,claimId,taskClientId=null,read,node,button,body,t,detail,reviewCommand}) {
  const language=t('es','en');
  const dueLabel=value=>value??t('Sin fecha','No due date');
  function form(item,parentVersion,cursors=[null],draft=null) {
    const cursor=cursors.at(-1);
    void read(async live=>{
      const fresh=await client.readTask(item.id);
      const row=taskClientId?projectBoundTaskReadRecord(fresh,null,taskClientId):projectClaimTaskReadPage({items:[fresh],nextCursor:null},{claimId,known:[item]}).items[0];
      if (!live() || row.id!==item.id || fresh.version!==item.version) throw Error('Task changed');
      const choices=await client.readTaskAssignees(taskClientId?{claimId:null,clientId:taskClientId}:claimId,{cursor});
      if (new Set(choices.items.map(m=>m.membershipId)).size!==choices.items.length
        || choices.nextCursor && (!choices.items.length || cursors.includes(choices.nextCursor))) throw Error('Invalid assignee page');
      return choices;
    },choices=>{
      const group=node('div');
      group.dataset.staffTaskEditFields='';
      function field(label,name,tag) {
        const container=node('label',label), control=node(tag);
        control.name=name; container.append(control);group.append(container);
        return control;
      }
      const title=field(t('Título','Title'),'title','input');
      title.required=true;title.maxLength=200;title.value=draft?.title??item.title;
      const priority=field(t('Prioridad','Priority'),'priority','select');
      for (const [value,label] of Object.entries(priorities)) {
        const option=node('option',t(...label));option.value=value;priority.append(option);
      }
      priority.value=draft?.priority??item.priority;
      const due=field(t('Vencimiento (UTC)','Due (UTC)'),'dueAt','input');
      due.type='datetime-local';due.step='0.001';due.value=draft?.dueAt??utcInput(item.dueAt);
      const assignee=field(t('Responsable','Assignee'),'assigneeMembershipId','select');
      const keep=node('option',t('Conservar responsable actual','Keep current assignee'));
      keep.value='';assignee.append(keep);
      for (const member of choices.items) {
        const option=node('option');
        option.value=member.membershipId;
        setTaskAssigneeChoiceLabel(option,member,choices.items,language);
        assignee.append(option);
      }
      assignee.value='';
      const values=()=>({title:title.value,priority:priority.value,dueAt:due.value});
      const error=node('p');error.setAttribute('role','status');
      const browse=next=>form(item,parentVersion,next,values());
      body.append(node('h4',t('Editar tarea','Edit task')),group);
      if(cursors.length>1)body.append(button(t('Responsables anteriores','Previous assignees'),()=>browse(cursors.slice(0,-1))));
      if(choices.nextCursor)body.append(button(t('Más responsables','More assignees'),()=>browse([...cursors,choices.nextCursor])));
      const review=button(t('Revisar cambios de la tarea','Review task changes'),()=>{
        const fields={};
        const titleValue=title.value.trim();
        if (!titleValue || titleValue.length>200 || !Object.hasOwn(priorities,priority.value)) {
          error.textContent=t('Verifica el título y la prioridad.','Check the title and priority.');return;
        }
        if(title.value!==item.title && titleValue!==item.title)fields.title=titleValue;
        if(priority.value!==item.priority)fields.priority=priority.value;
        try {Object.assign(fields,deadline(due.value,item.dueAt,due.validity?.badInput));}
        catch {error.textContent=t('Verifica el vencimiento en UTC.','Check the UTC due date.');return;}
        let assignment=null;
        if(assignee.value && assignee.value!==item.assigneeMembershipId) {
          const member=choices.items.find(m=>m.membershipId===assignee.value);
          if(!member){error.textContent=t('Selecciona un responsable de la lista.','Choose an assignee from the list.');return;}
          fields.assigneeMembershipId=member.membershipId;
          assignment={member,cursor,label:taskAssigneeChoiceLabel(member,choices.items,language)};
        }
        if(!Object.keys(fields).length){error.textContent=t('No hay cambios para revisar.','There are no changes to review.');return;}
        reviewCommand(item,parentVersion,fields,null,assignment);
      });
      review.dataset.staffTaskEditReview='';
      body.append(review,error,button(t('Volver a la tarea','Back to task'),()=>detail(item)));
    },'update',parentVersion);
  }
  function summary(item,fields,assignment) {
    const list=node('dl');
    function change(label,from,to) { list.append(node('dt',label),node('dd',from+' → '+to)); }
    if(Object.hasOwn(fields,'title'))change(t('Título','Title'),item.title,fields.title);
    if(Object.hasOwn(fields,'priority'))change(t('Prioridad','Priority'),t(...priorities[item.priority]),t(...priorities[fields.priority]));
    if(Object.hasOwn(fields,'dueAt'))change(t('Vencimiento','Due'),dueLabel(item.dueAt),dueLabel(fields.dueAt));
    if(assignment) {
      const next=assignment.label.includes(assignment.member.membershipId)?assignment.label:assignment.label+' · '+assignment.member.membershipId;
      change(t('Responsable','Assignee'),taskReadAssigneeLabel(item,language),next);
    }
    return list;
  }
  return {form,summary};
}
