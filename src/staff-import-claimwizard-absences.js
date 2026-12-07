import {clientAssetId as uuid,closedAssetObject as closed} from './staff-client-asset-sdk.js';

const positive=n=>Number.isSafeInteger(n)&&n>0&&n<=2147483647;
const validCursor=c=>c===null||typeof c==='string'&&c.trim()===c&&c.length>0&&c.length<=500;
const changed=()=>Object.assign(Error('The export comparison changed.'),{status:412});
export function absenceReader({read,request}){
  return function readAbsences({previousGeneration,currentGeneration,cursor=null,signal}){
    if(!positive(previousGeneration)||!positive(currentGeneration)||previousGeneration>=currentGeneration||!validCursor(cursor))
      throw TypeError('Two ordered export generations are required.');
    const query=new URLSearchParams({previousGeneration,currentGeneration,limit:'25'});
    if(cursor!==null)query.set('cursor',cursor);
    return request(async active=>{
      const page=await read('/v1/import-center/claimwizard-export-absences?'+query,active);
      if(!closed(page,['previousGeneration','currentGeneration','ambiguousMissing','items','nextCursor'])
        ||page.previousGeneration!==previousGeneration||page.currentGeneration!==currentGeneration
        ||!Number.isSafeInteger(page.ambiguousMissing)||page.ambiguousMissing<0||page.ambiguousMissing>10000
        ||!Array.isArray(page.items)||page.items.length>25||!validCursor(page.nextCursor)
        ||page.nextCursor!==null&&(page.items.length!==25||page.nextCursor===cursor))throw changed();
      const items=page.items.map(row=>{
        if(!closed(row,['proposalId','rowNumber'])||!uuid(row.proposalId)||!positive(row.rowNumber)||row.rowNumber>100)throw changed();
        return Object.freeze({proposalId:row.proposalId.toLowerCase(),rowNumber:row.rowNumber});
      });
      return Object.freeze({...page,items:Object.freeze(items)});
    },signal);
  };
}

export function absenceComparison({sdk,run,checkAccess,context}){
  let panel=null,visited=[];
  const clear=()=>{panel=null;visited=[];};
  function load(previousGeneration,direction='first'){
    const {ready,visible,head}=context();
    if(!ready||!visible||!head?.exportClosed||!positive(previousGeneration)||previousGeneration>=head.snapshotGeneration)return false;
    const prior=visited,old=panel;
    if(direction==='next'&&!old?.nextCursor||direction==='previous'&&prior.length<2)return false;
    const cursor=direction==='next'?old.nextCursor:direction==='previous'?prior.at(-2).cursor:null;
    const ancestors=direction==='next'?prior:direction==='previous'?prior.slice(0,-2):[];
    return run(async(ticket,signal)=>{
      const verify=async()=>{
        if(!await checkAccess(ticket,false))return false;
        const fresh=await sdk.readClaimWizardStatus({signal});
        if(!await checkAccess(ticket,false))return false;
        if(!context().visible||!fresh?.exportClosed||fresh.snapshotGeneration!==head.snapshotGeneration
          ||fresh.checkpointVersion!==head.checkpointVersion)throw changed();
        return true;
      };
      if(!await verify())return false;
      const page=await sdk.readClaimWizardAbsences({previousGeneration,currentGeneration:head.snapshotGeneration,cursor,signal});
      if(!await verify())return false;
      const ids=page.items.map(row=>row.proposalId+'/'+row.rowNumber),all=ancestors.flatMap(p=>p.ids).concat(ids);
      if(new Set(all).size!==all.length||page.nextCursor&&ancestors.some(p=>p.cursor===page.nextCursor)
        ||direction!=='first'&&old.ambiguousMissing!==page.ambiguousMissing)throw changed();
      visited=[...ancestors,{cursor,ids}];panel=page;return true;
    });
  }
  return {load,clear,get state(){return panel;},get page(){return visited.length;}};
}

export function renderAbsences({root,node,button,en,state,controller}){
  const head=state.providerStatus;
  if(!head?.exportClosed||head.snapshotGeneration<2||!state.mortgageVisible)return false;
  const report=state.absences;
  const section=node('section'),title=node('h3',en?'Rows absent from the current export':'Filas ausentes de la exportación actual');
  section.append(title);
  if(report){
    section.dataset.claimwizardAbsences=String(report.currentGeneration);
    title.tabIndex=-1;title.dataset.importReadFocus='cw-absences-result';
    section.append(node('p',en?`Generations ${report.previousGeneration} and ${report.currentGeneration} · Page ${state.absencePage}`:
      `Generaciones ${report.previousGeneration} y ${report.currentGeneration} · Página ${state.absencePage}`));
    section.append(node('p',(en?'Missing identities with multiple prior rows':'Identidades ausentes con varias filas previas')+' · '+report.ambiguousMissing));
    const list=node('ul');
    for(const row of report.items)list.append(node('li',(en?'Proposal ':'Propuesta ')+row.proposalId+(en?' · Row ':' · Fila ')+row.rowNumber));
    section.append(report.items.length?list:node('p',en?'No individual rows to review.':'No hay filas individuales para revisar.'));
    const pageButton=(name,key,dir)=>button(name,key,()=>controller.absences.load(report.previousGeneration,dir),'cw-absences-result');
    if(state.absencePage>1)section.append(pageButton(en?'Previous page':'Página anterior','cw-absences-previous','previous'));
    if(report.nextCursor)section.append(pageButton(en?'Next page':'Página siguiente','cw-absences-next','next'));
    section.append(button(en?'Back to source status':'Volver al estado del origen','cw-absences-close',controller.load,'cw-absences-open'));
  }else{
    const label=node('label',en?'Previous closed generation':'Generación cerrada anterior'),field=node('input');
    field.type='number';field.min='1';field.max=String(head.snapshotGeneration-1);field.step='1';field.required=true;
    field.value=field.max;field.dataset.importReadFocus='cw-absences-generation';label.append(field);
    section.append(label,button(en?'Compare closed exports':'Comparar exportaciones cerradas','cw-absences-open',()=>{
      if(field.reportValidity && !field.reportValidity())return false;
      return controller.absences.load(Number(field.value));
    },'cw-absences-result'));
  }
  root.append(section);return Boolean(report);
}
