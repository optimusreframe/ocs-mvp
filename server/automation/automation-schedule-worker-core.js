const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const OBSERVABLE_STATUSES=new Set(['idle','lease_lost','created','cancelled','expired','failed']);

function observationFor(result){
  const status=OBSERVABLE_STATUSES.has(result?.status)?result.status:'failed';
  return Object.freeze({eventType:'automation.schedule',status});
}

function notify(onResult,result){
  try{
    const pending=onResult(observationFor(result));
    if(pending&&typeof pending.then==='function')pending.catch(()=>{});
  }catch{}
}

export function createAutomationScheduleWorker({repository,pollIntervalMs=5000,sleep=(ms,signal)=>new Promise((resolve)=>{
  if(signal?.aborted)return resolve();
  let timer;
  const finish=()=>{clearTimeout(timer);signal?.removeEventListener('abort',finish);resolve();};
  timer=setTimeout(finish,ms);
  signal?.addEventListener('abort',finish,{once:true});
})}={}){
  if(!repository||typeof repository.lease!=='function'||typeof repository.finish!=='function')throw new TypeError('Automation schedule worker requires a repository.');
  if(!Number.isInteger(pollIntervalMs)||pollIntervalMs<250||pollIntervalMs>60_000)throw new TypeError('Automation schedule poll interval is invalid.');
  return Object.freeze({
    async processOne({signal}={}){
      if(signal?.aborted)return Object.freeze({status:'interrupted'});
      const intent=await repository.lease({leaseSeconds:300,...(signal?{signal}:{})});
      if(signal?.aborted)return Object.freeze({status:'interrupted'});
      if(!intent)return Object.freeze({status:'idle'});
      if(!UUID.test(intent.id??'')||!UUID.test(intent.lease_token??''))throw new Error('Automation schedule lease returned an invalid fence.');
      let outcome;
      try{outcome=await repository.finish({actionId:intent.id,leaseToken:intent.lease_token,...(signal?{signal}:{})});}
      catch(error){if(signal?.aborted)return Object.freeze({status:'interrupted'});throw error;}
      if(signal?.aborted)return Object.freeze({status:'interrupted'});
      if(!outcome)return Object.freeze({status:'lease_lost'});
      return Object.freeze({status:outcome.status,terminalReason:outcome.terminal_reason??null,approvalId:outcome.approval_id??null});
    },
    async run({signal,onResult=(result)=>process.stdout.write(`automation schedule worker: ${result.status}\n`)}={}){
      if(signal!==undefined&&(!signal||typeof signal.aborted!=='boolean'))throw new TypeError('Automation schedule worker signal is invalid.');
      while(!signal?.aborted){
        let result;
        try{result=await this.processOne({signal});}
        catch{result=Object.freeze({status:signal?.aborted?'interrupted':'failed'});}
        if(signal?.aborted)break;
        notify(onResult,result);
        if(result.status==='idle'||result.status==='failed'||result.status==='lease_lost')await sleep(pollIntervalMs,signal);
      }
      return Object.freeze({status:'stopped'});
    },
  });
}
