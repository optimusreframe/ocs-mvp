import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { RELEASE_WORKER_CANDIDATES, RELEASE_WORKER_COMPONENT_EXPORTS, releaseWorkerProbeEnvironment } from './release-worker-candidates.mjs';

// Trusted probe code is written only into the disposable installed bundle copy.
// Count attempted operations even if a candidate catches the guard's exception.
export const WORKER_PROBE_GUARD_SOURCE = `
 import net from 'node:net';import dns from 'node:dns';import dgram from 'node:dgram';import cp from 'node:child_process';import{syncBuiltinESMExports}from'node:module';
 let attempts=0;const deny=()=>{attempts++;throw new Error('Release worker probe attempted an external operation.');};
 net.Socket.prototype.connect=deny;net.Server.prototype.listen=deny;dgram.Socket.prototype.connect=deny;dgram.Socket.prototype.send=deny;dgram.Socket.prototype.bind=deny;
 for(const name of ['lookup','lookupService','resolve','resolveAny','resolve4','resolve6','resolveCname','resolveMx','resolveNaptr','resolveNs','resolvePtr','resolveSoa','resolveSrv','resolveTxt','reverse']){
  if(typeof dns[name]==='function')dns[name]=deny;if(typeof dns.promises[name]==='function')dns.promises[name]=deny;
  if(typeof dns.Resolver.prototype[name]==='function')dns.Resolver.prototype[name]=deny;if(typeof dns.promises.Resolver.prototype[name]==='function')dns.promises.Resolver.prototype[name]=deny;
 }
 for(const name of ['spawn','spawnSync','exec','execSync','execFile','execFileSync','fork'])cp[name]=deny;
 globalThis.fetch=deny;syncBuiltinESMExports();
 process.on('exit',()=>{if(attempts)process.exitCode=70;});
 export const assertNoProbeOperations=()=>{if(attempts)throw new Error('Worker probe external operation count was nonzero.');};
`;

export async function verifyReleaseWorkerCandidates(temporaryRoot) {
 const guardPath=path.join(temporaryRoot,'.ocs-worker-probe-guard.mjs');
 await writeFile(guardPath,WORKER_PROBE_GUARD_SOURCE,{flag:'wx'});
 const guardUrl=pathToFileURL(guardPath).href;
 const environments=Object.fromEntries(RELEASE_WORKER_CANDIDATES.map(p=>[p.kind,releaseWorkerProbeEnvironment(p)]));
 const imports=spawnSync(process.execPath,['--import',guardUrl,'--input-type=module','--eval',`
  import assert from 'node:assert/strict';import{assertNoProbeOperations}from ${JSON.stringify(guardUrl)};
  const profiles=${JSON.stringify(RELEASE_WORKER_CANDIDATES)},components=${JSON.stringify(RELEASE_WORKER_COMPONENT_EXPORTS)},envs=${JSON.stringify(environments)};
  const runtime=await import('./server/production-worker-runtime.js'),backup=await import('./server/db/backup-worker-runtime-config.js');
  for(const[module,exports]of Object.entries(components)){const candidate=await import('./'+module);for(const name of exports)assert.equal(typeof candidate[name],'function',module+'#'+name);}
  for(const p of profiles){
   await import('./'+p.entrypoint);
   const namespace=await import('./'+p.registryModule),exported=namespace[p.registryExport],registry=p.registryKey?exported[p.registryKey]:exported;
   if(p.kind==='backup'){const config=backup.parseBackupWorkerRuntimeConfig(envs[p.kind]);assert.throws(()=>backup.assertBackupWorkerCompositionRegistered({config,registry}),/invalid or unavailable/);}
   else{const config=runtime.parseProductionWorkerConfig({env:envs[p.kind],workerKind:p.kind});assert.throws(()=>runtime.assertProductionWorkerRegistered({config,registry}),/invalid or unavailable/);}
  }
  assertNoProbeOperations();process.stdout.write('Worker candidate imports and 14 empty-registry refusals PASS.');
 `],{cwd:temporaryRoot,env:releaseWorkerProbeEnvironment(RELEASE_WORKER_CANDIDATES[0]),encoding:'utf8',timeout:10000,maxBuffer:1024*1024});
 assert.equal(imports.status,0,'worker candidates must import and reject unregistered compositions offline');
 assert.equal(imports.stderr,'');
 assert.equal(imports.stdout,'Worker candidate imports and 14 empty-registry refusals PASS.');
 const results=[];
 for(const profile of RELEASE_WORKER_CANDIDATES){
  const run=spawnSync(process.execPath,['--import',guardUrl,profile.entrypoint,...profile.args],{
   cwd:temporaryRoot,env:environments[profile.kind],encoding:'utf8',timeout:10000,maxBuffer:1024*1024,
  });
  assert.equal(run.status,profile.expectedExit,profile.kind+' must refuse startup with its empty registry');
  assert.match(run.stderr,profile.kind==='backup'?/no valid static production composition/:/did not start|failed to start|could not start/i,profile.kind);
  assert.doesNotMatch(run.stdout+run.stderr,/ERR_MODULE_NOT_FOUND|Cannot find module|SyntaxError|ReferenceError|ECONNREFUSED|ENOTFOUND|fetch failed|listening on|probe attempted an external/i,profile.kind);
  results.push(Object.freeze({kind:profile.kind,status:run.status,emptyCompositionRefused:true}));
 }
 return Object.freeze({workerKinds:results.length,uniqueEntrypoints:new Set(RELEASE_WORKER_CANDIDATES.map(p=>p.entrypoint)).size,componentModules:Object.keys(RELEASE_WORKER_COMPONENT_EXPORTS).length,importsPassed:true,networkOrProcessOperationsAttempted:false,cliResults:Object.freeze(results)});
}
