import {readdir,readFile,writeFile,mkdir,copyFile,lstat,chmod,access} from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
const root=process.cwd(),destination=path.resolve(root,'.checkpoint-publish/2026-11-23'),policy=JSON.parse(await readFile('scripts/documentation-policy.json','utf8'));
const selected=new Set(['.gitignore','.env.example','index.html','package.json','package-lock.json','vite.config.js',...policy.allowedMarkdown]);
async function collect(dir){for(const item of await readdir(dir,{withFileTypes:true})){if(item.name==='node_modules'||item.name==='.DS_Store'||item.name.startsWith('.env'))continue;const file=path.join(dir,item.name);if(item.isDirectory())await collect(file);else if(item.isFile()&&!/\.(?:md|log|tmp|pem|key|p12|pfx|zip)$/i.test(file))selected.add(file);else if(item.isSymbolicLink())throw Error('Source symlink requires review: '+file);}}
for(const dir of ['src','server','packages','scripts','.github'])await collect(dir);
for(const f of ['tasks/contracts/ocs-core-api-draft.yaml','tasks/generate-authorization-matrix.mjs','tasks/security/build-audit-inventory.mjs','tasks/acceptance/ac14-route-inventory.mjs','tasks/acceptance/ac-crosswalk-t830.js','tasks/local-release-gates/generate-gate-matrix.mjs'])selected.add(f);
for(const file of ['docs/checkpoints/2026-11-23/VALIDACION.json'])selected.add(file);
await mkdir(path.join(root,'tasks/checkpoints/2026-11-23'),{recursive:true});
for(const file of policy.allowedMarkdown){const source=await readFile(file,'utf8');for(const match of source.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)){const target=match[1];if(/^(?:https?:|mailto:|#)/.test(target))continue;const relative=decodeURIComponent(target.split('#',1)[0].replace(/^<|>$/g,''));if(!relative)continue;const resolved=path.resolve(path.dirname(file),relative);if(resolved!==root&&!resolved.startsWith(root+path.sep))throw Error('Documentation link leaves workspace: '+file);try{await access(resolved);}catch{throw Error('Missing documentation link in '+file+': '+relative);}}}
await mkdir(destination,{recursive:true});const files=[];
for(const file of [...selected].sort()){
 if(path.isAbsolute(file)||file.split(path.sep).includes('..'))throw Error('Unsafe checkpoint path.');
 const stat=await lstat(file);if(!stat.isFile()||stat.isSymbolicLink())throw Error('Expected reviewed regular source: '+file);
 const bytes=await readFile(file);const out=path.join(destination,file);await mkdir(path.dirname(out),{recursive:true});await copyFile(file,out);await chmod(out,stat.mode&0o777);files.push({path:file,bytes:bytes.length,mode:(stat.mode&0o111)?'100755':'100644',sha256:createHash('sha256').update(bytes).digest('hex')});
}
await writeFile(path.join(destination,'.ocs-checkpoint-candidate'),'Audited source candidate; no remote mutation authorized by this marker.\n');
const manifest={checkpoint:'2026-11-23',repository:'optimusreframe/ocs-mvp',publication:'pending exclusion review',files:files.length,bytes:files.reduce((n,f)=>n+f.bytes,0),entries:files,dependenciesRecreatedBy:'npm ci',noRemoteWrites:true};
await writeFile('tasks/checkpoints/2026-11-23/candidate-manifest.json',JSON.stringify(manifest,null,2)+'\n');
console.log(JSON.stringify({destination,files:manifest.files,bytes:manifest.bytes,noRemoteWrites:true}));
