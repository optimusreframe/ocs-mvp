export function createClaimUpdateRecovery({root,note,btn,t,flow,sdk,client,own,claim,auth,live,onComplete}){
  let unknown=null;
  function pending(message){
    root.replaceChildren();note(message||t('Hay un cambio del expediente pendiente de confirmación.','A claim change is awaiting confirmation.')).focus();
    btn(t('Consultar intento original','Check original attempt'),'Recover',()=>resolve(false));
    if(unknown&&flow.journal.matches(unknown)&&flow.state.outcome==='unknown')btn(t('Revisar bloqueo del intento','Review blocking the attempt'),'PrepareFence',()=>{
      root.replaceChildren();note(t('El bloqueo impide envíos posteriores con la misma clave.','Blocking prevents later submissions with the same key.'));
      btn(t('Confirmar bloqueo','Confirm blocking'),'ConfirmFence',()=>resolve(true)).focus();btn(t('Volver','Back'),'Back',()=>pending());
    });
  }
  async function resolve(cancel){
    const m=flow.journal.read().marker;if(!own(m)||cancel&&(!unknown||!flow.journal.matches(unknown)))throw Error('Claim attempt changed');
    const a=await claim();if(!a.write)throw Object.assign(Error('Access changed'),{status:403});
    const safe={};let outcome='';
    for(const method of ['readIntent','cancelIntent','current'])safe[method]=async(...args)=>{
      if(!(await auth()).write||!flow.journal.matches(m))throw Object.assign(Error('Access changed'),{status:403});const r=await sdk[method](...args);
      if(!(await auth()).write)throw Object.assign(Error('Access changed'),{status:403});if(method!=='current')outcome=r.state;return r;
    };
    const ok=await flow.resolve(client,safe,cancel,()=>live()&&flow.journal.matches(m));if(!live())return;
    if(ok){unknown=null;await onComplete({outcome,version:m.version});return;}
    const state=flow.state;if(state.denialStatus)throw Object.assign(Error('Access changed'),{status:state.denialStatus});
    unknown=state.outcome==='unknown'?m:null;
    pending(state.outcome==='legacy'?t('Se requiere la revisión histórica original.','The original historical review is required.'):
      t('Todavía no se pudo confirmar el resultado.','The outcome could not yet be confirmed.'));
  }
  return {pending,reset(){unknown=null;}};
}
