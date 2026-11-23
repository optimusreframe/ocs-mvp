/** Local test evidence only; not part of the application or release graph. */
import {mkdirSync,mkdtempSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
let standaloneRun;
export function createApiTestEvidenceRun({baseDirectory=process.env.OCS_TEST_EVIDENCE_ROOT??'tasks/evidence/runtime-qa'}={}){
 if(typeof baseDirectory!=='string'||!baseDirectory.trim())throw new TypeError('A local test evidence directory is required.');
 const base=path.resolve(baseDirectory);mkdirSync(base,{recursive:true,mode:0o700});
 const directory=mkdtempSync(path.join(base,'api-run-'));
 return Object.freeze({directory,environment:Object.freeze({OCS_TEST_EVIDENCE_RUN_ROOT:directory})});
}
export function apiTestEvidenceDirectory(moduleUrl,{runRoot=process.env.OCS_TEST_EVIDENCE_RUN_ROOT}={}){
 const name=path.basename(fileURLToPath(moduleUrl));
 if(!/^[a-z0-9][a-z0-9.-]*\.test\.js$/i.test(name))throw new TypeError('Evidence requires a test module basename.');
 if(runRoot===undefined)runRoot=(standaloneRun??=createApiTestEvidenceRun()).directory;
 if(typeof runRoot!=='string'||!path.isAbsolute(runRoot))throw new TypeError('An absolute test evidence run directory is required.');
 const directory=path.join(runRoot,name);mkdirSync(directory,{recursive:true,mode:0o700});return directory;
}
