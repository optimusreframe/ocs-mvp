import {createStaffClientAssetController} from './staff-client-asset-controller.js';
import {clientPolicyholderFields} from './staff-client-policyholder-sdk.js';

const fail=status=>Object.assign(Error('Policyholder access or version changed'),{status});
const readable=c=>['clients.read','claims.write'].every(p=>c.capabilities.includes(p));
const writable=c=>readable(c)&&c.capabilities.includes('clients.write');

export function openStaffHolderMaintenance({id,row,marker=null,cursor=null,filter='active',run,el,t,button,parentRead,journal,authz,getContext,storage,back}){
  const holderId=row.id;
  const label=status=>({active:t('Activo','Active'),archived:t('Archivado','Archived'),deleted:t('Eliminado','Deleted')})[status];
  const version=n=>t('Versión ','Version ')+n;
  const stale=t('El titular cambió. Revisa su versión actual.','The policyholder changed. Review the current version.');
  const pendingMessage=t('Consulta el resultado pendiente antes de editar.','Check the pending result before editing.');
  function screen(mode='detail',previous=null,fields=null,expected=null,notice=''){
    return run('holder-maintenance',async(api,{caps,scope},guard)=>{
      if(!readable(caps)||mode!=='detail'&&!writable(caps))throw fail(403);
      const parent=await parentRead(api,id,guard);
      const owned=()=>{try{guard();return true;}catch{return false;}};
      const sdk=api.clientPolicyholders();
      async function readRecord(){
        const record=writable(caps)?await sdk.read(id,holderId,owned):
          (await api.readPolicyholders(id,{status:filter,cursor,limit:25})).items.find(item=>item.id===holderId);
        guard();
        const legacyDeleted=record?.status==='deleted'&&['recover','fence','confirm'].includes(mode)&&writable(caps);
        if(!record||record.id!==holderId||record.clientId!==id||!legacyDeleted&&!['active','archived'].includes(record.status)||
          !writable(caps)&&record.status!==filter)throw fail(404);
        return record;
      }
      const record=await readRecord();
      if((await parentRead(api,id,guard)).version!==parent.version)throw fail(409);
      if(previous&&(previous.record.version!==record.version||previous.parent.version!==parent.version))throw fail(412);
      if(['edit','review','confirm'].includes(mode)&&parent.status!=='active')throw fail(409);
      if(mode==='review'||mode==='confirm'){
        fields=clientPolicyholderFields('update',fields);
        if(record.displayName===fields.displayName&&record.status===fields.status)throw fail(409);
      }
      if(mode!=='confirm'&&mode!=='recover'&&mode!=='fence')return {record,parent};
      const recovery=mode!=='confirm';
      if(recovery&&(!expected||expected.entity!=='policyholder'||expected.kind!=='update'||expected.targetId!==holderId||!journal.matches(expected)))throw fail(409);
      const client=Object.create(api);
      let appliedVersion;
      async function verifyReceiptAuthority(){
        guard();
        await parentRead(api,id,guard);
        const fresh=await authz(api);guard();
        if(fresh.scope!==scope||!writable(fresh.caps))throw fail(403);
      }
      const checkedSdk={...sdk,async write(...args){
        let saved;
        try{saved=await sdk.write(...args);}catch(e){
          const m=journal.read().marker;
          if(e.status===412&&owned()&&m?.key===args[5]&&m.entity==='policyholder'&&m.targetId===holderId)journal.retire(m);
          throw e;
        }
        await verifyReceiptAuthority();appliedVersion=saved.version;return saved;
      },async intent(...args){
        const outcome=await sdk.intent(...args);
        await verifyReceiptAuthority();return outcome;
      }};
      Object.defineProperty(client,'clientPolicyholders',{value:()=>checkedSdk});
      let denial;
      const writer=createStaffClientAssetController({client,clientId:id,current:owned,getContext,storage,onDenied:e=>{denial=e;}});
      try{
        let ok;
        if(recovery)ok=await writer.recover(mode==='fence'?'fence':'read');
        else{
          if(!await writer.begin('policyholder','update',holderId)||writer.state.form.row.version!==record.version)throw denial??fail(412);
          if(!writer.edit(fields)||!writer.review())throw fail(409);
          ok=await writer.confirm();
        }
        guard();if(denial)throw denial;
        const state=writer.state;
        if(!ok&&!['unknown','legacy'].includes(state.message)){
          if(state.message==='changed')throw fail(412);
          throw Error('Policyholder result unavailable');
        }
        const currentRecord=await readRecord();
        if((await parentRead(api,id,guard)).version!==parent.version)throw fail(409);
        return {record:currentRecord,parent,confirmed:Boolean(state.committed),appliedVersion,reviewedVersion:expected?.expectedVersion,outcome:state.message};
      }finally{writer.dispose();}
    },(where,data,{caps})=>{
      const {record,parent}=data;
      const section=el('section'),heading=el('h3',record.displayName);
      section.dataset.staffHolderDetail=holderId;heading.tabIndex=-1;where.append(section);
      const identity=el('p',holderId+' · '+label(record.status)+' · '+version(record.version));
      identity.id='holder-identity-'+holderId;section.append(heading,identity);
      const message=data.confirmed?t('Cambio de titular confirmado. ','Policyholder change confirmed. ')+(data.appliedVersion?version(data.appliedVersion):
        t('Versión revisada ','Reviewed version ')+data.reviewedVersion):
        data.outcome==='unknown'||data.outcome==='legacy'?pendingMessage:
        data.outcome==='fenced'?t('Envío pendiente bloqueado.','Pending submission blocked.'):notice;
      if(message){const note=el('p',message);note.setAttribute('role','status');section.append(note);}
      const control=(text,key,fn)=>{const result=button(text,'staffHolder'+key,fn);section.append(result);return result;};
      let focus=heading;
      if(mode==='edit'){
        const form=el('form'),field=el('label',t('Nombre del titular','Policyholder name')),input=el('input');
        input.value=record.displayName;input.maxLength=200;input.required=true;input.dataset.staffHolderName='';
        field.append(input);form.append(field);
        const review=el('button',t('Revisar nombre','Review name'));review.type='submit';review.dataset.staffHolderReview='';form.append(review);section.append(form);
        form.addEventListener('submit',event=>{event.preventDefault();if(!where.contains(form)||!form.isConnected)return;
          const displayName=input.value.trim();if(displayName&&displayName!==record.displayName)void screen('review',data,{displayName,status:record.status});
        });focus=input;
      }else if(mode==='review'){
        const change=el('p',record.status===fields.status?record.displayName+' → '+fields.displayName:
          record.displayName+' · '+label(record.status)+' → '+label(fields.status));
        change.id='holder-change-'+holderId;section.append(change);
        const warning=record.status===fields.status?
          t('El apellido también se usa en la identificación de Portal por contacto y código postal.','The surname is also used for Portal identification by contact and ZIP code.'):
          fields.status==='archived'?
          t('Al archivar, este titular perderá acceso a Portal en todos sus expedientes. Se conservarán los vínculos y el acceso de los demás titulares.','Archiving removes this policyholder’s Portal access to all their claims. Claim links and other policyholders’ access are preserved.'):
          t('Al reactivar, se requerirá una sesión nueva de Portal. Se comprobarán la identidad y los vínculos existentes.','After reactivation, a new Portal session is required. Portal checks the existing identity and claim links.');
        const note=el('p',warning);note.id='holder-review-'+holderId;section.append(note);
        focus=control(t('Confirmar cambio','Confirm change'),'Confirm',()=>screen('confirm',data,fields));focus.setAttribute('aria-describedby',[identity.id,change.id,note.id].join(' '));
      }else{
        const state=journal.read(),m=state.marker;
        if(writable(caps)&&m?.entity==='policyholder'&&m.targetId===holderId&&m.kind==='update'){
          control(t('Comprobar resultado pendiente','Check pending result'),'Recover',()=>screen('recover',null,null,m));
          if(data.outcome==='unknown')control(t('Bloquear envío pendiente','Block pending submission'),'Fence',()=>{
            const confirm=control(t('Confirmar bloqueo','Confirm blocking submission'),'ConfirmFence',()=>screen('fence',null,null,m));confirm.focus();
          });
        }else if(writable(caps)&&!state.error&&!m&&parent.status==='active'&&record.status!=='deleted'){
          control(t('Editar nombre','Edit name'),'Edit',()=>screen('edit',data));
          const archive=record.status==='active';
          control(archive?t('Archivar titular','Archive policyholder'):t('Reactivar titular','Reactivate policyholder'),archive?'Archive':'Reactivate',
            ()=>screen('review',data,{displayName:record.displayName,status:archive?'archived':'active'}));
        }
      }
      control(t('Volver a titulares','Back to policyholders'),'Back',()=>back());focus.focus();
    },null,()=>back(),async e=>{
      if([403,404].includes(e.status)){void back();return true;}
      if(mode!=='detail'){void screen('detail',null,null,null,[409,412].includes(e.status)?stale:pendingMessage);return true;}
      return false;
    });
  }
  return screen(marker?'recover':'detail',null,null,marker);
}
